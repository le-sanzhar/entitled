// Turn pasted CSV files into the engine's data: catalog, payments, customers with access.
// Pure functions. Every problem is reported with its line number; a bad row is never imported.

import type { Account, Catalog, CatalogItem, Grant, Payment } from '../engine/types';
import { normEmail } from '../engine/reconcile';
import { parseCsv, type CsvRow } from './csv';

export interface RowError {
  line: number;
  message: string;
}

export const MAX_ROWS = 5000;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Column names are matched without case, spaces or dashes: "Payer Email" = "payer_email". */
const normHeader = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, '_');

interface Table {
  rows: { line: number; get: (column: string) => string }[];
  errors: RowError[];
}

function table(text: string, required: string[]): Table {
  const all = parseCsv(text);
  if (!all.length) return { rows: [], errors: [{ line: 1, message: 'The file is empty.' }] };
  const [head, ...body] = all;
  const columns = head.cells.map(normHeader);
  const missing = required.filter((c) => !columns.includes(c));
  if (missing.length) {
    return { rows: [], errors: [{ line: head.line, message: `Missing columns: ${missing.join(', ')}. The first line must name the columns.` }] };
  }
  if (body.length > MAX_ROWS) {
    return { rows: [], errors: [{ line: head.line, message: `Too many rows: ${body.length}. Import at most ${MAX_ROWS} at a time.` }] };
  }
  const index = new Map(columns.map((c, i) => [c, i]));
  return {
    rows: body.map((r: CsvRow) => ({ line: r.line, get: (c: string) => (index.has(c) ? r.cells[index.get(c)!] ?? '' : '') })),
    errors: [],
  };
}

/** "2026-12-01" or a full ISO time -> "2026-12-01T00:00:00Z". Undefined when blank, null when invalid. */
function date(value: string): string | undefined | null {
  if (!value) return undefined;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00Z` : value;
  const t = Date.parse(iso);
  if (!/^\d{4}-\d{2}-\d{2}/.test(value) || Number.isNaN(t)) return null;
  return new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** "$12.50", "12,50" or "12.5" -> 1250 cents. Null when not a number. */
function cents(value: string): number | null {
  const cleaned = value.replace(/[^\d.,-]/g, '').replace(/,(\d{1,2})$/, '.$1').replace(/,/g, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

/** Small stable hash for ids of rows that have none. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

const safeId = (s: string) => s.replace(/[^a-zA-Z0-9_.:-]/g, '-');

// ---- Payments ------------------------------------------------------------------------------

export const PAYMENT_COLUMNS = ['payer_email', 'sku', 'amount', 'paid_at'];

export function parsePayments(text: string): { items: Payment[]; errors: RowError[] } {
  const t = table(text, PAYMENT_COLUMNS);
  const items: Payment[] = [];
  const errors = [...t.errors];
  for (const { line, get } of t.rows) {
    const problems: string[] = [];
    const email = normEmail(get('payer_email'));
    if (!EMAIL_RE.test(email)) problems.push(`payer_email "${get('payer_email')}" is not an email`);
    const sku = get('sku');
    if (!sku) problems.push('sku is empty');
    const amount = cents(get('amount'));
    if (amount === null) problems.push(`amount "${get('amount')}" is not a number`);
    const paidAt = date(get('paid_at'));
    if (!paidAt) problems.push(`paid_at "${get('paid_at')}" is not a date like 2026-12-01`);
    const rawStatus = (get('status') || 'paid').toLowerCase();
    const status = ['paid', 'succeeded', 'success'].includes(rawStatus) ? 'paid' : rawStatus === 'refunded' ? 'refunded' : null;
    if (!status) problems.push(`status "${get('status')}" must be paid or refunded`);
    const refundedAt = date(get('refunded_at'));
    if (refundedAt === null) problems.push(`refunded_at "${get('refunded_at')}" is not a date`);
    const periodEnd = date(get('period_end'));
    if (periodEnd === null) problems.push(`period_end "${get('period_end')}" is not a date`);
    if (problems.length) {
      errors.push({ line, message: problems.join('; ') });
      continue;
    }
    const p: Payment = {
      id: get('id') || `pay_${hash([email, sku, get('amount'), get('paid_at')].join('|'))}`,
      payerEmail: email,
      sku,
      amount: amount!,
      currency: (get('currency') || 'USD').toUpperCase(),
      paidAt: paidAt!,
      status: status!,
    };
    if (get('payer_name')) p.payerName = get('payer_name');
    if (refundedAt) p.refundedAt = refundedAt;
    if (status === 'refunded' && !refundedAt) p.refundedAt = paidAt!;
    if (periodEnd) p.periodEnd = periodEnd;
    items.push(p);
  }
  return { items, errors };
}

// ---- Customers and access --------------------------------------------------------------------

export const ACCESS_COLUMNS = ['email'];

export const accountIdFor = (email: string) => `acct_${hash(normEmail(email))}`;

export function parseAccess(text: string): { accounts: Account[]; grants: Grant[]; errors: RowError[] } {
  const t = table(text, ACCESS_COLUMNS);
  const errors = [...t.errors];
  const accounts = new Map<string, Account>();
  const grants = new Map<string, Grant>();
  for (const { line, get } of t.rows) {
    const problems: string[] = [];
    const email = normEmail(get('email'));
    if (!EMAIL_RE.test(email)) problems.push(`email "${get('email')}" is not an email`);
    const grantedAt = date(get('granted_at'));
    if (grantedAt === null) problems.push(`granted_at "${get('granted_at')}" is not a date`);
    const expiresAt = date(get('expires_at'));
    if (expiresAt === null) problems.push(`expires_at "${get('expires_at')}" is not a date`);
    const resource = get('resource');
    const id = accountIdFor(email);
    const grantId = safeId(`grant_${id}_${resource}`);
    if (resource && grants.has(grantId)) problems.push(`${email} already has a row for "${resource}"`);
    if (problems.length) {
      errors.push({ line, message: problems.join('; ') });
      continue;
    }
    const account = accounts.get(email) ?? { id, email };
    if (get('name') && !account.name) account.name = get('name');
    accounts.set(email, account);
    if (!resource) continue;
    const g: Grant = { id: grantId, accountId: id, resource, grantedAt: grantedAt ?? '' };
    if (get('tier')) g.tier = get('tier').toLowerCase();
    if (expiresAt) g.expiresAt = expiresAt;
    grants.set(grantId, g);
  }
  return { accounts: [...accounts.values()], grants: [...grants.values()], errors };
}

// ---- Catalog ------------------------------------------------------------------------------------

export const CATALOG_COLUMNS = ['sku', 'name', 'kind', 'resource'];

export function parseCatalog(text: string): { catalog: Catalog; errors: RowError[] } {
  const t = table(text, CATALOG_COLUMNS);
  const errors = [...t.errors];
  const items = new Map<string, CatalogItem>();
  for (const { line, get } of t.rows) {
    const problems: string[] = [];
    const sku = get('sku');
    if (!sku) problems.push('sku is empty');
    const rawKind = get('kind').toLowerCase().replace(/[\s-]/g, '_');
    const kind = rawKind === 'subscription' ? 'subscription' : ['one_time', 'onetime'].includes(rawKind) ? 'one_time' : null;
    if (!kind) problems.push(`kind "${get('kind')}" must be subscription or one_time`);
    const resource = get('resource');
    if (!resource) problems.push('resource is empty');
    const price = get('monthly_price') ? cents(get('monthly_price')) : undefined;
    if (price === null) problems.push(`monthly_price "${get('monthly_price')}" is not a number`);
    if (problems.length) {
      errors.push({ line, message: problems.join('; ') });
      continue;
    }
    const item = items.get(sku) ?? { sku, name: get('name') || sku, kind: kind!, grants: [] };
    const tier = get('tier') ? get('tier').toLowerCase() : undefined;
    item.grants.push(tier ? { resource, tier } : { resource });
    if (price != null && item.monthlyPrice === undefined) item.monthlyPrice = price;
    if (get('currency')) item.currency = get('currency').toUpperCase();
    items.set(sku, item);
  }

  // Tier order per resource: cheaper monthly plan = lower tier.
  const tiers = new Map<string, { tier: string; price: number; order: number }[]>();
  let order = 0;
  for (const item of items.values()) {
    for (const g of item.grants) {
      if (!g.tier) continue;
      const list = tiers.get(g.resource) ?? [];
      if (!list.some((x) => x.tier === g.tier)) list.push({ tier: g.tier, price: item.monthlyPrice ?? 0, order: order++ });
      tiers.set(g.resource, list);
    }
  }
  const tierOrder = Object.fromEntries([...tiers].map(([resource, list]) => [
    resource, list.sort((a, b) => a.price - b.price || a.order - b.order).map((x) => x.tier),
  ]));
  return { catalog: { items: [...items.values()], tierOrder }, errors };
}
