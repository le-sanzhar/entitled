// Entitled business logic. Storage and the customer's service are injected,
// so the same code runs in Forge and in unit tests.
//
// Rules from the spec:
// - The engine finds problems; AI never changes anything.
// - A fix runs only after a human confirms it in the UI (confirmed flag).
// - Fixes are idempotent: repeated clicks or requests never double-grant.
// - Every fix is logged: who, when, what, and on which evidence.
// - Before granting, the payment must belong to the account (scenario 5 is never auto-fixed).

import { reconcile, expectedForEmail, normEmail, payerEmailsFor, type ExpectedEntitlement } from '../engine/reconcile';
import type { Account, Catalog, EngineInput, EngineResult, Grant, Mismatch, Payment } from '../engine/types';
import { buildDemoData, DEMO_CATALOG } from '../demo/data';
import type { ServiceAdapter } from './adapter';
import { can, denial, DEFAULT_SETTINGS, type AccessSettings, type Action, type Actor } from './access';
import { deleteList, getList, KEYS, LIST_KEYS, setList, type Store } from './store';
import { parseAccess, parseCatalog, parsePayments, type RowError } from '../import/parse';
import type { ImportKind } from '../import/examples';

export interface AuditEntry {
  id: string;
  at: string;
  actorAccountId: string;
  mismatchId: string;
  reason: Mismatch['reason'];
  direction: Mismatch['direction'];
  email: string;
  resource?: string;
  action: Mismatch['action'];
  actionLabel: string;
  evidence: Mismatch['evidence'];
  outcome: string;
  /** The data was imported: the fix changed Entitled's copy only, the real system still needs the same change. */
  recordedOnly?: boolean;
}

export interface Meta {
  demoLoadedAt?: string;
  /** Set when a person imported their own data; the demo label goes away. */
  importedAt?: string;
  lastRunAt?: string;
}

export interface ImportResult {
  status: 'preview' | 'imported' | 'invalid' | 'refused' | 'busy';
  message?: string;
  counts?: Record<string, number>;
  errors?: RowError[];
  warnings?: string[];
}

export type FixResult =
  | { status: 'applied'; entry: AuditEntry }
  | { status: 'already_applied'; entry: AuditEntry }
  | { status: 'already_resolved' }
  | { status: 'busy'; message: string }
  | { status: 'refused'; message: string };

export interface CustomerView {
  email: string;
  account?: Account;
  paid: (Payment & { productName: string })[];
  shouldHave: ExpectedEntitlement[];
  granted: Grant[];
  mismatches: LabeledMismatch[];
  history: AuditEntry[];
  known: boolean;
}

/** An account a payment from another email may belong to (scenario 5). */
export interface Candidate {
  id: string;
  email: string;
  name?: string;
}

export type LabeledMismatch = Mismatch & { actionLabel: string; candidates?: Candidate[] };
export type OverviewResult = Omit<EngineResult, 'mismatches'> & { mismatches: LabeledMismatch[] };

const AUDIT_LIMIT = 1000;
const REPEAT_WINDOW_MS = 60_000;
/** One writer at a time: fixes read and rewrite shared lists (access records, log). */
const WRITE_LOCK = 'entitled:lock:writes';
const LOCK_TTL_SECONDS = 60;
const LOCK_ATTEMPTS = 12;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export class EntitledService {
  constructor(
    private readonly store: Store,
    private readonly adapter: ServiceAdapter,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  private nowIso() {
    return this.clock().toISOString().replace(/\.\d{3}Z$/, 'Z');
  }

  async loadInput(): Promise<EngineInput> {
    const [catalog, payments, accounts, grants, identityLinks] = await Promise.all([
      this.store.get<Catalog>(KEYS.catalog),
      getList<Payment>(this.store, KEYS.payments),
      this.adapter.listAccounts(),
      this.adapter.getGrants(),
      this.store.get<Record<string, string>>(KEYS.identityLinks),
    ]);
    return {
      catalog: catalog ?? DEMO_CATALOG, payments, accounts, grants, now: this.nowIso(), identityLinks: identityLinks ?? {},
    };
  }

  async meta(): Promise<Meta> {
    return (await this.store.get<Meta>(KEYS.meta)) ?? {};
  }

  async settings(): Promise<AccessSettings> {
    return { ...DEFAULT_SETTINGS, ...((await this.store.get<AccessSettings>(KEYS.settings)) ?? {}) };
  }

  /** Undefined when allowed, otherwise the reason in plain words. */
  async authorize(action: Action, actor: Actor): Promise<string | undefined> {
    if (!actor.accountId) return 'Unknown user.';
    return can(action, actor, await this.settings()) ? undefined : denial(action);
  }

  async saveSettings(next: Partial<AccessSettings>, actor: Actor): Promise<{ status: 'saved'; settings: AccessSettings } | { status: 'refused'; message: string }> {
    const refused = await this.authorize('settings', actor);
    if (refused) return { status: 'refused', message: refused };
    const settings = { ...(await this.settings()), agentsCanFix: next.agentsCanFix === true };
    await this.store.set(KEYS.settings, settings);
    return { status: 'saved', settings };
  }

  private label(m: Mismatch, input: EngineInput): LabeledMismatch {
    const labeled: LabeledMismatch = { ...m, actionLabel: actionLabel(m, input.catalog) };
    if (m.candidateAccountIds?.length) {
      labeled.candidates = input.accounts
        .filter((a) => m.candidateAccountIds!.includes(a.id))
        .map((a) => ({ id: a.id, email: normEmail(a.email), name: a.name }));
    }
    return labeled;
  }

  /** Run fn while holding the write lock; wait briefly if someone else holds it. */
  private async withWriteLock<T>(fn: () => Promise<T>): Promise<T | { status: 'busy'; message: string }> {
    for (let attempt = 0; attempt < LOCK_ATTEMPTS; attempt++) {
      if (await this.store.setIfAbsent(WRITE_LOCK, { at: this.nowIso() }, LOCK_TTL_SECONDS)) {
        try {
          return await fn();
        } finally {
          await this.store.delete(WRITE_LOCK);
        }
      }
      await sleep(150 + attempt * 100);
    }
    return { status: 'busy', message: 'Another change is being saved. Please try again in a few seconds.' };
  }

  /** Full reconciliation for the overview page. */
  async overview(): Promise<{ result: OverviewResult; meta: Meta; counts: Record<string, number> }> {
    const input = await this.loadInput();
    const result = reconcile(input);
    const meta = { ...(await this.meta()), lastRunAt: input.now };
    await this.store.set(KEYS.meta, meta);
    return {
      result: { ...result, mismatches: result.mismatches.map((m) => this.label(m, input)) },
      meta,
      counts: { payments: input.payments.length, accounts: input.accounts.length, grants: input.grants.length, products: input.catalog.items.length },
    };
  }

  /** Paid / should have / granted / mismatches for one customer email. */
  async customer(email: string): Promise<CustomerView> {
    const input = await this.loadInput();
    const target = normEmail(email);
    const account = input.accounts.find((a) => normEmail(a.email) === target);
    const names = new Map(input.catalog.items.map((i) => [i.sku, i.name]));
    const payerEmails = payerEmailsFor(input, target);
    const paid = input.payments
      .filter((p) => payerEmails.has(normEmail(p.payerEmail)))
      .sort((a, b) => b.paidAt.localeCompare(a.paidAt))
      .map((p) => ({ ...p, productName: names.get(p.sku) ?? p.sku }));
    const granted = account ? input.grants.filter((g) => g.accountId === account.id) : [];
    const all = reconcile(input).mismatches;
    // Include identity mismatches where this account is a candidate (scenario 5).
    const mismatches = all
      .filter((m) => normEmail(m.email) === target || (account && m.candidateAccountIds?.includes(account.id)))
      .map((m) => this.label(m, input));
    const audit = await getList<AuditEntry>(this.store, KEYS.audit);
    return {
      email: target,
      account,
      paid,
      shouldHave: expectedForEmail(input, target),
      granted,
      mismatches,
      history: audit.filter((e) => normEmail(e.email) === target).slice(0, 10),
      known: Boolean(account) || paid.length > 0,
    };
  }

  /** Apply the recommended fix for one mismatch, after human confirmation. */
  async applyFix(mismatchId: string, actor: Actor, confirmed: boolean): Promise<FixResult> {
    if (!confirmed) return { status: 'refused', message: 'A person must confirm this change first.' };
    const refused = await this.authorize('fix', actor);
    if (refused) return { status: 'refused', message: refused };
    return this.withWriteLock(() => this.applyFixLocked(mismatchId, actor.accountId));
  }

  private async applyFixLocked(mismatchId: string, actorAccountId: string): Promise<FixResult> {
    // Idempotency: a repeat of the same fix within the window returns the first result.
    const fixes = await this.recentFixes();
    const previous = fixes[mismatchId];
    if (previous) return { status: 'already_applied', entry: previous };

    // Re-run the engine on fresh data: never act on a stale screen.
    const input = await this.loadInput();
    const m = reconcile(input).mismatches.find((x) => x.id === mismatchId);
    if (!m) return { status: 'already_resolved' };
    if (!m.action.autoFixable || m.action.type === 'MANUAL_REVIEW') {
      return { status: 'refused', message: 'This case needs a manual review: the payment and the account do not match.' };
    }

    // Identity check before giving access: every payment behind the fix must come from this account's email
    // or from a payer email a person has already linked to this account.
    const account = input.accounts.find((a) => a.id === m.accountId);
    if (!account) return { status: 'refused', message: 'Account not found in the service.' };
    if (m.action.type !== 'REVOKE') {
      const own = payerEmailsFor(input, account.email);
      const payments = input.payments.filter((p) => m.evidence.paymentIds.includes(p.id));
      const foreign = payments.find((p) => !own.has(normEmail(p.payerEmail)));
      if (!payments.length || foreign) {
        return { status: 'refused', message: 'The payment does not belong to this account. Review it manually.' };
      }
    }

    const outcome = await this.execute(m);
    const recordedOnly = Boolean((await this.meta()).importedAt) || undefined;
    const entry = await this.log(fixes, m, {
      actorAccountId, email: m.email, action: m.action, actionLabel: actionLabel(m, input.catalog), outcome, recordedOnly,
    });
    return { status: 'applied', entry };
  }

  /**
   * Scenario 5: a person checked that a payment from another email belongs to this account.
   * Only records the link; access is then granted through the normal confirmed fix.
   */
  async linkIdentity(mismatchId: string, accountId: string, actor: Actor, confirmed: boolean): Promise<FixResult> {
    if (!confirmed) return { status: 'refused', message: 'A person must confirm this change first.' };
    const refused = await this.authorize('fix', actor);
    if (refused) return { status: 'refused', message: refused };
    return this.withWriteLock(() => this.linkIdentityLocked(mismatchId, accountId, actor.accountId));
  }

  private async linkIdentityLocked(mismatchId: string, accountId: string, actorAccountId: string): Promise<FixResult> {
    const fixes = await this.recentFixes();
    const previous = fixes[mismatchId];
    if (previous) return { status: 'already_applied', entry: previous };
    const input = await this.loadInput();
    const m = reconcile(input).mismatches.find((x) => x.id === mismatchId);
    if (!m) return { status: 'already_resolved' };
    if (m.reason !== 'IDENTITY_MISMATCH') return { status: 'refused', message: 'Only a payment from an unknown email can be linked.' };
    const account = input.accounts.find((a) => a.id === accountId);
    if (!account) return { status: 'refused', message: 'Account not found in the service.' };

    const payer = normEmail(m.email);
    await this.store.set(KEYS.identityLinks, { ...(input.identityLinks ?? {}), [payer]: account.id });
    const entry = await this.log(fixes, m, {
      actorAccountId,
      email: normEmail(account.email),
      action: { type: 'LINK_IDENTITY', accountId: account.id, autoFixable: false },
      actionLabel: `Link ${payer} to ${normEmail(account.email)}`,
      outcome: `Payments from ${payer} now count for ${normEmail(account.email)}.`,
    });
    return { status: 'applied', entry };
  }

  private async log(
    fixes: Record<string, AuditEntry>,
    m: Mismatch,
    e: Pick<AuditEntry, 'actorAccountId' | 'email' | 'action' | 'actionLabel' | 'outcome' | 'recordedOnly'>,
  ): Promise<AuditEntry> {
    const at = this.nowIso();
    const entry: AuditEntry = {
      id: `audit_${m.id}_${Date.parse(at)}`,
      at,
      mismatchId: m.id,
      reason: m.reason,
      direction: m.direction,
      resource: m.resource,
      evidence: m.evidence,
      ...e,
    };
    fixes[m.id] = entry;
    const audit = await getList<AuditEntry>(this.store, KEYS.audit);
    await this.store.set(KEYS.fixes, fixes);
    await setList(this.store, KEYS.audit, [entry, ...audit.filter((x) => x.id !== entry.id)].slice(0, AUDIT_LIMIT));
    return entry;
  }

  /** Fixes from the last minute only, so this record stays small. */
  private async recentFixes(): Promise<Record<string, AuditEntry>> {
    const all = (await this.store.get<Record<string, AuditEntry>>(KEYS.fixes)) ?? {};
    const now = this.clock().getTime();
    return Object.fromEntries(Object.entries(all).filter(([, e]) => now - Date.parse(e.at) < REPEAT_WINDOW_MS));
  }

  private async execute(m: Mismatch): Promise<string> {
    const a = m.action;
    switch (a.type) {
      case 'GRANT': {
        const g = await this.adapter.grant({ accountId: a.accountId!, resource: a.resource!, tier: a.tier, expiresAt: a.expiresAt }, this.nowIso());
        return `Access granted (${g.id}).`;
      }
      case 'REVOKE': {
        const r = await this.adapter.revoke(a.grantId!);
        return r.removed ? 'Access removed.' : 'Access was already removed.';
      }
      case 'CHANGE_TIER': {
        const g = await this.adapter.changeTier(a.grantId!, a.tier, a.expiresAt);
        return g ? `Plan changed to ${a.tier}.` : 'Access record not found.';
      }
      case 'EXTEND': {
        const g = await this.adapter.extend(a.grantId!, a.expiresAt);
        return g ? `Access extended to ${a.expiresAt ? a.expiresAt.slice(0, 10) : 'no end date'}.` : 'Access record not found.';
      }
      default:
        return 'No change.';
    }
  }

  async audit(limit = 50): Promise<AuditEntry[]> {
    return (await getList<AuditEntry>(this.store, KEYS.audit)).slice(0, limit);
  }

  /**
   * Import one pasted CSV file. apply=false only checks it. A file with any bad row is not imported.
   * Each file replaces the current data of its kind; the engine then runs on the new data.
   */
  async importData(kind: ImportKind, text: string, actor: Actor, apply: boolean): Promise<ImportResult> {
    const refused = await this.authorize('manageData', actor);
    if (refused) return { status: 'refused', message: refused };
    const input = await this.loadInput();
    const warnings: string[] = [];
    let counts: Record<string, number>;
    let errors: RowError[];
    let write: () => Promise<void>;

    if (kind === 'catalog') {
      const r = parseCatalog(text);
      errors = r.errors;
      counts = { products: r.catalog.items.length };
      write = () => this.store.set(KEYS.catalog, r.catalog);
    } else if (kind === 'payments') {
      const r = parsePayments(text);
      errors = r.errors;
      const items = new Map(input.catalog.items.map((i) => [i.sku, i]));
      const unknown = [...new Set(r.items.filter((p) => !items.has(p.sku)).map((p) => p.sku))];
      if (unknown.length) {
        warnings.push(`Products not in the catalog: ${unknown.join(', ')}. Entitled ignores these payments until the catalog has them.`);
      }
      for (const p of r.items) {
        if (!p.periodEnd && items.get(p.sku)?.kind === 'subscription') p.periodEnd = plusOneMonth(p.paidAt);
      }
      counts = { payments: r.items.length };
      write = () => setList(this.store, KEYS.payments, r.items);
    } else {
      const r = parseAccess(text);
      errors = r.errors;
      counts = { customers: r.accounts.length, accessRecords: r.grants.length };
      write = async () => {
        await setList(this.store, KEYS.accounts, r.accounts);
        await setList(this.store, KEYS.grants, r.grants);
      };
    }

    if (errors.length) return { status: 'invalid', counts, errors: errors.slice(0, 50), warnings };
    if (!apply) return { status: 'preview', counts, warnings };
    const done = await this.withWriteLock(async () => {
      await write();
      await this.store.delete(KEYS.fixes);
      const { demoLoadedAt: _demo, ...meta } = await this.meta();
      await this.store.set(KEYS.meta, { ...meta, importedAt: this.nowIso() });
      return { status: 'imported' as const, counts, warnings };
    });
    return done;
  }

  /** Fill payments, catalog and the demo LMS so every scenario fires. Runs the real engine afterwards. */
  async loadDemo(): Promise<Meta> {
    const data = buildDemoData(this.clock());
    await this.store.set(KEYS.catalog, data.catalog);
    await setList(this.store, KEYS.payments, data.payments);
    await setList(this.store, KEYS.accounts, data.accounts);
    await setList(this.store, KEYS.grants, data.grants);
    await this.store.delete(KEYS.fixes);
    await deleteList(this.store, KEYS.audit);
    await this.store.delete(KEYS.identityLinks);
    const meta: Meta = { demoLoadedAt: this.nowIso() };
    await this.store.set(KEYS.meta, meta);
    return meta;
  }

  /** Remove all data Entitled stored, except the access settings. */
  async resetDemo(): Promise<void> {
    const singles = Object.values(KEYS).filter((k) => !LIST_KEYS.includes(k) && k !== KEYS.settings);
    await Promise.all([
      ...LIST_KEYS.map((k) => deleteList(this.store, k)),
      ...singles.map((k) => this.store.delete(k)),
    ]);
  }
}

/** Same day next month, e.g. 2026-12-01 -> 2027-01-01 (end of month is clamped by Date). */
function plusOneMonth(iso: string): string {
  const d = new Date(iso);
  d.setUTCMonth(d.getUTCMonth() + 1);
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

/** Button text for the recommended action, in plain English. */
export function actionLabel(m: Mismatch, catalog: Catalog): string {
  const a = m.action;
  const what = resourceLabel(a.resource ?? m.resource ?? '', a.tier, catalog);
  switch (a.type) {
    case 'GRANT':
      return m.reason === 'ENROLLMENT_MISSING' ? `Enroll in ${what}` : `Grant ${what} access`;
    case 'REVOKE':
      return `Remove ${resourceLabel(m.resource ?? '', undefined, catalog)} access`;
    case 'CHANGE_TIER':
      return m.direction === 'under' ? `Upgrade to ${cap(a.tier ?? '')}` : `Downgrade to ${cap(a.tier ?? '')}`;
    case 'EXTEND':
      return `Extend access to ${a.expiresAt ? a.expiresAt.slice(0, 10) : 'no end date'}`;
    default:
      return 'Review manually';
  }
}

function resourceLabel(resource: string, tier: string | undefined, catalog: Catalog): string {
  // "course:typescript", "presets:film": use the product's name from the catalog.
  if (resource.includes(':')) {
    const item = catalog.items.find((i) => i.grants.some((g) => g.resource === resource));
    return item ? item.name.replace(/ \(course\)$/, '') : resource.slice(resource.indexOf(':') + 1).replace(/-/g, ' ');
  }
  return tier ? `${cap(tier)} ${resource}` : resource;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
