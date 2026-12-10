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
import { KEYS, type Store } from './store';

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
}

export interface Meta {
  demoLoadedAt?: string;
  lastRunAt?: string;
}

export type FixResult =
  | { status: 'applied'; entry: AuditEntry }
  | { status: 'already_applied'; entry: AuditEntry }
  | { status: 'already_resolved' }
  | { status: 'refused'; message: string };

export interface CustomerView {
  email: string;
  account?: Account;
  paid: (Payment & { productName: string })[];
  shouldHave: ExpectedEntitlement[];
  granted: Grant[];
  mismatches: (Mismatch & { actionLabel: string })[];
  history: AuditEntry[];
  known: boolean;
}

export type LabeledMismatch = Mismatch & { actionLabel: string };
export type OverviewResult = Omit<EngineResult, 'mismatches'> & { mismatches: LabeledMismatch[] };

const AUDIT_LIMIT = 300;
const REPEAT_WINDOW_MS = 60_000;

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
      this.store.get<Payment[]>(KEYS.payments),
      this.adapter.listAccounts(),
      this.adapter.getGrants(),
      this.store.get<Record<string, string>>(KEYS.identityLinks),
    ]);
    return {
      catalog: catalog ?? DEMO_CATALOG, payments: payments ?? [], accounts, grants, now: this.nowIso(), identityLinks: identityLinks ?? {},
    };
  }

  async meta(): Promise<Meta> {
    return (await this.store.get<Meta>(KEYS.meta)) ?? {};
  }

  /** Full reconciliation for the overview page. */
  async overview(): Promise<{ result: OverviewResult; meta: Meta; counts: Record<string, number> }> {
    const input = await this.loadInput();
    const result = reconcile(input);
    const meta = { ...(await this.meta()), lastRunAt: input.now };
    await this.store.set(KEYS.meta, meta);
    return {
      result: { ...result, mismatches: result.mismatches.map((m) => ({ ...m, actionLabel: actionLabel(m, input.catalog) })) },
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
      .map((m) => ({ ...m, actionLabel: actionLabel(m, input.catalog) }));
    const audit = (await this.store.get<AuditEntry[]>(KEYS.audit)) ?? [];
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
  async applyFix(mismatchId: string, actorAccountId: string, confirmed: boolean): Promise<FixResult> {
    if (!confirmed) return { status: 'refused', message: 'A person must confirm this change first.' };
    if (!actorAccountId) return { status: 'refused', message: 'Unknown user.' };

    // Idempotency: a repeat of the same fix within the window returns the first result.
    const fixes = (await this.store.get<Record<string, AuditEntry>>(KEYS.fixes)) ?? {};
    const previous = fixes[mismatchId];
    if (previous && this.clock().getTime() - Date.parse(previous.at) < REPEAT_WINDOW_MS) {
      return { status: 'already_applied', entry: previous };
    }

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
    const entry = await this.log(fixes, m, {
      actorAccountId, email: m.email, action: m.action, actionLabel: actionLabel(m, input.catalog), outcome,
    });
    return { status: 'applied', entry };
  }

  /**
   * Scenario 5: a person checked that a payment from another email belongs to this account.
   * Only records the link; access is then granted through the normal confirmed fix.
   */
  async linkIdentity(mismatchId: string, accountId: string, actorAccountId: string, confirmed: boolean): Promise<FixResult> {
    if (!confirmed) return { status: 'refused', message: 'A person must confirm this change first.' };
    if (!actorAccountId) return { status: 'refused', message: 'Unknown user.' };
    const fixes = (await this.store.get<Record<string, AuditEntry>>(KEYS.fixes)) ?? {};
    const previous = fixes[mismatchId];
    if (previous && this.clock().getTime() - Date.parse(previous.at) < REPEAT_WINDOW_MS) {
      return { status: 'already_applied', entry: previous };
    }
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
    e: Pick<AuditEntry, 'actorAccountId' | 'email' | 'action' | 'actionLabel' | 'outcome'>,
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
    const audit = (await this.store.get<AuditEntry[]>(KEYS.audit)) ?? [];
    await this.store.set(KEYS.fixes, fixes);
    await this.store.set(KEYS.audit, [entry, ...audit.filter((x) => x.id !== entry.id)].slice(0, AUDIT_LIMIT));
    return entry;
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
    return ((await this.store.get<AuditEntry[]>(KEYS.audit)) ?? []).slice(0, limit);
  }

  /** Fill payments, catalog and the demo LMS so every scenario fires. Runs the real engine afterwards. */
  async loadDemo(): Promise<Meta> {
    const data = buildDemoData(this.clock());
    await this.store.set(KEYS.catalog, data.catalog);
    await this.store.set(KEYS.payments, data.payments);
    await this.store.set(KEYS.accounts, data.accounts);
    await this.store.set(KEYS.grants, data.grants);
    await this.store.delete(KEYS.fixes);
    await this.store.delete(KEYS.audit);
    await this.store.delete(KEYS.identityLinks);
    const meta: Meta = { demoLoadedAt: this.nowIso() };
    await this.store.set(KEYS.meta, meta);
    return meta;
  }

  async resetDemo(): Promise<void> {
    await Promise.all(Object.values(KEYS).map((k) => this.store.delete(k)));
  }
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
  if (resource.startsWith('course:')) {
    const item = catalog.items.find((i) => i.grants.some((g) => g.resource === resource));
    return item ? item.name.replace(/ \(course\)$/, '') : resource.slice(7);
  }
  return tier ? `${cap(tier)} ${resource}` : resource;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
