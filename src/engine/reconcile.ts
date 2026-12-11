// Entitled reconciliation engine.
// Compares "paid" (payments) + "should have" (catalog) with "granted" (service grants)
// and returns every mismatch with its reason, evidence and a recommended action.
// Pure and deterministic: no I/O, no clock reads, no AI.

import type {
  CatalogItem, EngineInput, EngineResult, Grant, Mismatch, Payment, Reason, Tier,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;

/** What one account should have for one resource, and why. */
interface Expected {
  resource: string;
  tier?: Tier;
  /** undefined = lifetime access. */
  expiresAt?: string;
  /** The payment that defines this expectation (best tier, latest end date). */
  payment: Payment;
  item: CatalogItem;
}

const normEmail = (e: string) => e.trim().toLowerCase();
const ms = (iso: string) => Date.parse(iso);

/** Small deterministic hash (FNV-1a, 32-bit) for stable mismatch ids. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

export function reconcile(input: EngineInput): EngineResult {
  const now = ms(input.now);
  const graceMs = (input.graceDays ?? 0) * DAY_MS;
  const { catalog } = input;

  const itemBySku = new Map(catalog.items.map((i) => [i.sku, i]));
  const accountByEmail = new Map(input.accounts.map((a) => [normEmail(a.email), a]));
  const accountById = new Map(input.accounts.map((a) => [a.id, a]));
  /** Account for a payer email: same email, or a link a person confirmed. */
  const accountForPayer = (email: string) => {
    const e = normEmail(email);
    const linked = input.identityLinks?.[e];
    return accountByEmail.get(e) ?? (linked ? accountById.get(linked) : undefined);
  };

  const rank = (resource: string, tier?: Tier) => {
    const order = catalog.tierOrder[resource];
    if (!order || tier === undefined) return 0;
    const i = order.indexOf(tier);
    return i < 0 ? 0 : i;
  };

  /** Monthly list price of the subscription that gives resource+tier. */
  const monthlyPriceOf = (resource: string, tier?: Tier) => {
    const item = catalog.items.find((i) => i.kind === 'subscription'
      && i.grants.some((g) => g.resource === resource && g.tier === tier));
    return item?.monthlyPrice;
  };

  /** A payment still pays for access right now. */
  const isActive = (p: Payment, item: CatalogItem) => {
    if (p.status !== 'paid') return false;
    if (item.kind === 'one_time' || !p.periodEnd) return true;
    return ms(p.periodEnd) + graceMs >= now;
  };

  /** A grant still gives access right now. */
  const grantActive = (g: Grant) => !g.expiresAt || ms(g.expiresAt) > now;

  const mismatches: Mismatch[] = [];
  const push = (m: Omit<Mismatch, 'id'>) => {
    const key = [m.reason, m.accountId ?? normEmail(m.email), m.resource ?? '',
      ...m.evidence.paymentIds, '|', ...m.evidence.grantIds].join(':');
    mismatches.push({ id: `mm_${hash(key)}`, ...m });
  };

  // ---- 1. Split payments by the account they belong to -------------------------------
  const paymentsByAccount = new Map<string, { payment: Payment; item: CatalogItem }[]>();
  for (const payment of input.payments) {
    const item = itemBySku.get(payment.sku);
    if (!item) continue; // not something the catalog knows how to entitle
    const account = accountForPayer(payment.payerEmail);
    if (account) {
      const list = paymentsByAccount.get(account.id) ?? [];
      list.push({ payment, item });
      paymentsByAccount.set(account.id, list);
      continue;
    }
    // Scenario 5: money came from an email with no account. Never auto-fixed.
    if (!isActive(payment, item)) continue;
    const payerName = payment.payerName?.trim().toLowerCase();
    const candidates = payerName
      ? input.accounts.filter((a) => a.name?.trim().toLowerCase() === payerName).map((a) => a.id).sort()
      : [];
    push({
      direction: 'under',
      reason: 'IDENTITY_MISMATCH',
      email: normEmail(payment.payerEmail),
      resource: item.grants[0]?.resource,
      summary: `Payment for "${item.name}" came from ${normEmail(payment.payerEmail)}, but no account uses that email. `
        + (candidates.length ? 'An account with the same name exists: confirm it is the same person before granting access.'
          : 'Ask the customer which account should receive access.'),
      evidence: { paymentIds: [payment.id], grantIds: [], skus: [item.sku] },
      action: { type: 'MANUAL_REVIEW', autoFixable: false },
      candidateAccountIds: candidates,
      paidAmountAffected: payment.amount,
      currency: payment.currency,
    });
  }

  // ---- 2. Compare per account and resource -------------------------------------------
  const accounts = [...input.accounts].sort((a, b) => a.id.localeCompare(b.id));
  for (const account of accounts) {
    const paid = paymentsByAccount.get(account.id) ?? [];
    const { expected, inactive } = buildExpected(paid, rank, isActive);

    const grantsByResource = new Map<string, Grant>();
    for (const g of input.grants.filter((x) => x.accountId === account.id)) {
      const cur = grantsByResource.get(g.resource);
      // Keep the strongest grant per resource: active first, then higher tier, then later end.
      if (!cur || compareGrants(g, cur) > 0) grantsByResource.set(g.resource, g);
    }

    const resources = [...new Set([...expected.keys(), ...grantsByResource.keys()])].sort();
    for (const resource of resources) {
      const e = expected.get(resource);
      const g = grantsByResource.get(resource);

      if (e && !g) {
        const course = e.item.kind === 'one_time';
        push({
          direction: 'under',
          reason: course ? 'ENROLLMENT_MISSING' : 'NOT_GRANTED',
          email: account.email,
          accountId: account.id,
          resource,
          summary: course
            ? `Customer bought "${e.item.name}" but was never enrolled.`
            : `Customer paid for "${e.item.name}" but has no ${label(resource, e.tier)} access.`,
          evidence: { paymentIds: [e.payment.id], grantIds: [], skus: [e.item.sku] },
          action: { type: 'GRANT', accountId: account.id, resource, tier: e.tier, expiresAt: e.expiresAt, autoFixable: true },
          paidAmountAffected: e.payment.amount,
          currency: e.payment.currency,
        });
        continue;
      }

      if (e && g) {
        const re = rank(resource, e.tier);
        const rg = rank(resource, g.tier);
        if (rg < re) {
          push({
            direction: 'under',
            reason: 'WRONG_TIER_LOWER',
            email: account.email,
            accountId: account.id,
            resource,
            summary: `Customer paid for ${label(resource, e.tier)} but has ${label(resource, g.tier)}.`,
            evidence: { paymentIds: [e.payment.id], grantIds: [g.id], skus: [e.item.sku] },
            action: { type: 'CHANGE_TIER', accountId: account.id, resource, grantId: g.id, tier: e.tier, expiresAt: e.expiresAt, autoFixable: true },
            paidAmountAffected: e.payment.amount,
            currency: e.payment.currency,
          });
          continue;
        }
        if (rg > re && grantActive(g)) {
          const paidPrice = monthlyPriceOf(resource, e.tier) ?? 0;
          const grantedPrice = monthlyPriceOf(resource, g.tier);
          push({
            direction: 'over',
            reason: 'WRONG_TIER_HIGHER',
            email: account.email,
            accountId: account.id,
            resource,
            summary: `Customer pays for ${label(resource, e.tier)} but has ${label(resource, g.tier)}.`,
            evidence: { paymentIds: [e.payment.id], grantIds: [g.id], skus: [e.item.sku] },
            action: { type: 'CHANGE_TIER', accountId: account.id, resource, grantId: g.id, tier: e.tier, expiresAt: e.expiresAt, autoFixable: true },
            monthlyRevenueAtRisk: grantedPrice !== undefined ? Math.max(0, grantedPrice - paidPrice) : undefined,
            currency: e.item.currency ?? e.payment.currency,
          });
          continue;
        }
        if (rg === re && laterEnd(e.expiresAt, g.expiresAt)) {
          // Scenario 7: paid period goes further than the access end date.
          push({
            direction: 'under',
            reason: 'EXPIRY_NOT_EXTENDED',
            email: account.email,
            accountId: account.id,
            resource,
            summary: `Customer renewed "${e.item.name}" until ${day(e.expiresAt)}, but access ends ${day(g.expiresAt)}.`,
            evidence: { paymentIds: [e.payment.id], grantIds: [g.id], skus: [e.item.sku] },
            action: { type: 'EXTEND', accountId: account.id, resource, grantId: g.id, tier: g.tier, expiresAt: e.expiresAt, autoFixable: true },
            paidAmountAffected: e.payment.amount,
            currency: e.payment.currency,
          });
        }
        continue;
      }

      // g exists, nothing currently paid for this resource.
      if (!g || !grantActive(g)) continue;
      const past = (inactive.get(resource) ?? []).sort((a, b) => laterFirst(a.payment, b.payment));
      const refunded = past.find((p) => p.payment.status === 'refunded');
      const expired = past.find((p) => p.payment.status === 'paid');
      const basis = refunded ?? expired;
      const reason: Reason = refunded ? 'REFUNDED' : expired ? 'SUBSCRIPTION_EXPIRED' : 'NO_PAYMENT';
      const oneTime = basis?.item.kind === 'one_time';
      const monthly = monthlyPriceOf(resource, g.tier);
      push({
        direction: 'over',
        reason,
        email: account.email,
        accountId: account.id,
        resource,
        summary: reason === 'REFUNDED'
          ? `"${basis!.item.name}" was refunded on ${day(basis!.payment.refundedAt)}, but ${label(resource, g.tier)} access is still active.`
          : reason === 'SUBSCRIPTION_EXPIRED'
            ? `Subscription "${basis!.item.name}" ended on ${day(basis!.payment.periodEnd)}, but ${label(resource, g.tier)} access is still active.`
            : `${cap(label(resource, g.tier))} access is active, but there is no payment for it.`,
        evidence: { paymentIds: basis ? [basis.payment.id] : [], grantIds: [g.id], skus: basis ? [basis.item.sku] : [] },
        action: { type: 'REVOKE', accountId: account.id, resource, grantId: g.id, autoFixable: true },
        monthlyRevenueAtRisk: oneTime ? undefined : monthly,
        oneTimeRevenueAtRisk: oneTime ? basis!.payment.amount : undefined,
        currency: basis?.item.currency ?? basis?.payment.currency ?? catalogCurrency(catalog.items, resource),
      });
    }
  }

  // ---- 3. Stable order and totals ------------------------------------------------------
  mismatches.sort((a, b) => (a.direction === b.direction ? 0 : a.direction === 'under' ? -1 : 1)
    || a.email.localeCompare(b.email)
    || (a.resource ?? '').localeCompare(b.resource ?? '')
    || a.reason.localeCompare(b.reason)
    || a.id.localeCompare(b.id));

  const totals: EngineResult['totals'] = { under: 0, over: 0, monthlyRevenueAtRisk: {}, oneTimeRevenueAtRisk: {} };
  for (const m of mismatches) {
    totals[m.direction] += 1;
    const cur = m.currency ?? 'USD';
    if (m.monthlyRevenueAtRisk) totals.monthlyRevenueAtRisk[cur] = (totals.monthlyRevenueAtRisk[cur] ?? 0) + m.monthlyRevenueAtRisk;
    if (m.oneTimeRevenueAtRisk) totals.oneTimeRevenueAtRisk[cur] = (totals.oneTimeRevenueAtRisk[cur] ?? 0) + m.oneTimeRevenueAtRisk;
  }
  return { mismatches, totals };

  // ---- helpers that need the closure ------------------------------------------------------
  function compareGrants(a: Grant, b: Grant): number {
    const act = Number(grantActive(a)) - Number(grantActive(b));
    if (act) return act;
    const r = rank(a.resource, a.tier) - rank(b.resource, b.tier);
    if (r) return r;
    if (laterEnd(a.expiresAt, b.expiresAt)) return 1;
    if (laterEnd(b.expiresAt, a.expiresAt)) return -1;
    return b.id.localeCompare(a.id); // deterministic tie-break
  }
}

type Paid = { payment: Payment; item: CatalogItem };

/**
 * From one customer's payments, work out what they should have right now
 * (best tier and latest end date per resource) and which payments no longer count.
 */
function buildExpected(
  paid: Paid[],
  rank: (resource: string, tier?: Tier) => number,
  isActive: (p: Payment, item: CatalogItem) => boolean,
) {
  const expected = new Map<string, Expected>();
  const inactive = new Map<string, Paid[]>();
  for (const { payment, item } of paid) {
    for (const cg of item.grants) {
      if (!isActive(payment, item)) {
        const list = inactive.get(cg.resource) ?? [];
        list.push({ payment, item });
        inactive.set(cg.resource, list);
        continue;
      }
      const end = item.kind === 'one_time' ? undefined : payment.periodEnd;
      const cur = expected.get(cg.resource);
      const better = !cur
        || rank(cg.resource, cg.tier) > rank(cg.resource, cur.tier)
        || (rank(cg.resource, cg.tier) === rank(cg.resource, cur.tier) && laterEnd(end, cur.expiresAt));
      if (better) expected.set(cg.resource, { resource: cg.resource, tier: cg.tier, expiresAt: end, payment, item });
    }
  }
  return { expected, inactive };
}

/** What a payer email should have right now, according to the catalog. */
export interface ExpectedEntitlement {
  resource: string;
  tier?: Tier;
  expiresAt?: string;
  sku: string;
  productName: string;
  paymentId: string;
}

export function expectedForEmail(input: EngineInput, email: string): ExpectedEntitlement[] {
  const now = ms(input.now);
  const graceMs = (input.graceDays ?? 0) * DAY_MS;
  const itemBySku = new Map(input.catalog.items.map((i) => [i.sku, i]));
  const rank = (resource: string, tier?: Tier) => {
    const order = input.catalog.tierOrder[resource];
    if (!order || tier === undefined) return 0;
    return Math.max(0, order.indexOf(tier));
  };
  const isActive = (p: Payment, item: CatalogItem) => p.status === 'paid'
    && (item.kind === 'one_time' || !p.periodEnd || ms(p.periodEnd) + graceMs >= now);
  const emails = payerEmailsFor(input, email);
  const paid: Paid[] = input.payments
    .filter((p) => emails.has(normEmail(p.payerEmail)) && itemBySku.has(p.sku))
    .map((p) => ({ payment: p, item: itemBySku.get(p.sku)! }));
  return [...buildExpected(paid, rank, isActive).expected.values()]
    .sort((a, b) => a.resource.localeCompare(b.resource))
    .map((e) => ({ resource: e.resource, tier: e.tier, expiresAt: e.expiresAt, sku: e.item.sku, productName: e.item.name, paymentId: e.payment.id }));
}

/** The account email plus every payer email a person linked to that account. */
export function payerEmailsFor(input: Pick<EngineInput, 'accounts' | 'identityLinks'>, email: string): Set<string> {
  const target = normEmail(email);
  const emails = new Set([target]);
  const account = input.accounts.find((a) => normEmail(a.email) === target);
  if (account) {
    for (const [payer, accountId] of Object.entries(input.identityLinks ?? {})) {
      if (accountId === account.id) emails.add(normEmail(payer));
    }
  }
  return emails;
}

export { normEmail };

/** True when end date a is strictly later than b (undefined = lifetime = latest). */
function laterEnd(a?: string, b?: string): boolean {
  if (a === undefined) return b !== undefined;
  if (b === undefined) return false;
  return ms(a) > ms(b);
}

function laterFirst(a: Payment, b: Payment): number {
  return ms(b.paidAt) - ms(a.paidAt) || a.id.localeCompare(b.id);
}

function label(resource: string, tier?: Tier): string {
  const i = resource.indexOf(':');
  const name = i > 0 ? `${resource.slice(0, i)} "${resource.slice(i + 1)}"` : resource;
  return tier ? `${cap(tier)} ${name}` : name;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const day = (iso?: string) => (iso ? iso.slice(0, 10) : 'never');

function catalogCurrency(items: CatalogItem[], resource: string): string | undefined {
  return items.find((i) => i.grants.some((g) => g.resource === resource))?.currency;
}
