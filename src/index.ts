// Forge entry points: one resolver for the issue panel and the global page,
// plus the Rovo agent actions. Business logic lives in backend/service.ts.

import Resolver from '@forge/resolver';
import api, { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { EntitledService } from './backend/service';
import { DemoServiceAdapter } from './backend/adapter';
import type { Store } from './backend/store';
import { can, type Actor } from './backend/access';
import { adfText, pickCustomerEmail } from './backend/customer-email';
import { normEmail } from './engine/reconcile';
import { exampleCsv, IMPORT_HELP, type ImportKind } from './import/examples';

const IMPORT_KINDS: ImportKind[] = ['catalog', 'payments', 'access'];
const importKind = (v: unknown): ImportKind => (IMPORT_KINDS.includes(v as ImportKind) ? (v as ImportKind) : 'payments');

/** Forge Key-Value Store behind the Store interface. */
const kvsStore: Store = {
  async get<T>(key: string) {
    return (await kvs.get(key)) as T | undefined;
  },
  async set<T>(key: string, value: T) {
    await kvs.set(key, value as unknown as string);
  },
  async delete(key: string) {
    await kvs.delete(key);
  },
  async setIfAbsent<T>(key: string, value: T, ttlSeconds: number) {
    try {
      await kvs.set(key, value as unknown as string, { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: ttlSeconds, unit: 'SECONDS' } });
      return true;
    } catch (error) {
      // The key policy refuses an existing key. Anything else is a real error.
      if ((await kvs.get(key)) !== undefined) return false;
      throw error;
    }
  },
};

const service = () => new EntitledService(kvsStore, new DemoServiceAdapter(kvsStore));

/** Which customer a ticket is about (rules in backend/customer-email.ts). The user must be able to see the ticket. */
async function customerEmailForIssue(issueKey: string): Promise<{ email?: string; source?: string }> {
  const res = await api.asUser().requestJira(route`/rest/api/3/issue/${issueKey}?fields=reporter,summary,description`);
  if (!res.ok) return {};
  const issue = await res.json();
  const input = await service().loadInput();
  const known = new Set([...input.accounts.map((a) => normEmail(a.email)), ...input.payments.map((p) => normEmail(p.payerEmail))]);
  return pickCustomerEmail({
    text: `${issue.fields?.summary ?? ''} ${adfText(issue.fields?.description)}`,
    reporterEmail: issue.fields?.reporter?.emailAddress,
    known,
  });
}

/** The current user and whether they hold the Jira "Administer Jira" permission. Checked on the server for every change. */
async function currentActor(context: { accountId?: string }): Promise<Actor> {
  const accountId = String(context.accountId ?? '');
  if (!accountId) return { accountId, isAdmin: false };
  const res = await api.asUser().requestJira(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
  if (!res.ok) return { accountId, isAdmin: false };
  const body = await res.json();
  return { accountId, isAdmin: body?.permissions?.ADMINISTER?.havePermission === true };
}

const resolver = new Resolver();

resolver.define('getOverview', async () => service().overview());

resolver.define('getAudit', async () => service().audit(100));

resolver.define('getCustomer', async ({ payload }) => service().customer(String(payload.email ?? '')));

resolver.define('getIssueCustomer', async ({ context }) => {
  const issueKey = context.extension?.issue?.key as string | undefined;
  if (!issueKey) return { found: false };
  const { email, source } = await customerEmailForIssue(issueKey);
  if (!email) return { found: false, issueKey };
  return { found: true, issueKey, source, view: await service().customer(email) };
});

/** What the current user may do, so the UI can hide or disable buttons. The server checks again on every change. */
resolver.define('getAccess', async ({ context }) => {
  const actor = await currentActor(context);
  const settings = await service().settings();
  return {
    isAdmin: actor.isAdmin,
    canFix: can('fix', actor, settings),
    canManageData: can('manageData', actor, settings),
    settings,
  };
});

resolver.define('saveSettings', async ({ payload, context }) =>
  service().saveSettings({ agentsCanFix: payload.agentsCanFix === true }, await currentActor(context)));

resolver.define('applyFix', async ({ payload, context }) =>
  service().applyFix(String(payload.mismatchId), await currentActor(context), payload.confirmed === true));

resolver.define('linkIdentity', async ({ payload, context }) =>
  service().linkIdentity(String(payload.mismatchId), String(payload.accountId), await currentActor(context), payload.confirmed === true));

resolver.define('getImportExample', async ({ payload }) => {
  const kind = importKind(payload.kind);
  return { kind, text: exampleCsv(kind, new Date()), help: IMPORT_HELP[kind] };
});

resolver.define('importData', async ({ payload, context }) =>
  service().importData(importKind(payload.kind), String(payload.text ?? ''), await currentActor(context), payload.apply === true));

resolver.define('loadDemo', async ({ context }) => {
  const s = service();
  const refused = await s.authorize('manageData', await currentActor(context));
  if (refused) return { refused };
  await s.loadDemo();
  return s.overview();
});

resolver.define('resetDemo', async ({ context }) => {
  const s = service();
  const refused = await s.authorize('manageData', await currentActor(context));
  if (refused) return { refused };
  await s.resetDemo();
  return s.overview();
});

export const handler = resolver.getDefinitions();

// ---------------------------------------------------------------------------------------
// Rovo actions. Read-only: they explain the engine's result; fixes need a person in the UI.
// ---------------------------------------------------------------------------------------

interface RovoPayload {
  email?: string;
  issueKey?: string;
  direction?: string;
  context?: { jira?: { issueKey?: string } };
}

const FIX_POLICY = 'Entitled never changes access from chat. A support agent must confirm the fix with the button in the Entitled panel on the ticket.';

export async function getAccessStatus(payload: RovoPayload) {
  let email = payload.email ? normEmail(payload.email) : undefined;
  let source = email ? 'asked by user' : undefined;
  const issueKey = payload.context?.jira?.issueKey ?? payload.issueKey;
  if (!email && issueKey) ({ email, source } = await customerEmailForIssue(issueKey));
  if (!email) {
    return { found: false, message: 'No customer email found. Ask the user for the customer email or open the chat from a ticket.' };
  }
  const v = await service().customer(email);
  return {
    found: v.known,
    source: 'Entitled reconciliation engine (deterministic, no AI)',
    customerEmail: v.email,
    emailFoundIn: source,
    issueKey,
    account: v.account ? { id: v.account.id, name: v.account.name } : null,
    paid: v.paid.map((p) => ({ paymentId: p.id, product: p.productName, status: p.status, paidAt: p.paidAt, paidUntil: p.periodEnd ?? 'lifetime', amount: `${(p.amount / 100).toFixed(2)} ${p.currency}` })),
    shouldHave: v.shouldHave.map((e) => ({ access: label(e.resource, e.tier), until: e.expiresAt ?? 'lifetime', basedOnPayment: e.paymentId })),
    hasAccess: v.granted.map((g) => ({ grantId: g.id, access: label(g.resource, g.tier), until: g.expiresAt ?? 'no end date' })),
    mismatches: v.mismatches.map((m) => ({
      type: m.direction === 'under' ? 'under-entitlement (paid but not received)' : 'over-entitlement (has access without paying)',
      reason: m.reason,
      explanation: m.summary,
      evidence: m.evidence,
      recommendedAction: m.action.autoFixable ? m.actionLabel : 'Manual review: confirm the customer identity first',
    })),
    fixPolicy: FIX_POLICY,
  };
}

export async function findMismatches(payload: RovoPayload) {
  const { result } = await service().overview();
  const dir = payload.direction?.toLowerCase();
  const list = result.mismatches.filter((m) => (dir === 'under' || dir === 'over' ? m.direction === dir : true));
  return {
    source: 'Entitled reconciliation engine (deterministic, no AI)',
    totals: {
      underEntitled: result.totals.under,
      overEntitled: result.totals.over,
      monthlyRevenueAtRisk: result.totals.monthlyRevenueAtRisk,
      oneTimeRevenueAtRisk: result.totals.oneTimeRevenueAtRisk,
    },
    mismatches: list.slice(0, 20).map((m) => ({ customer: m.email, direction: m.direction, reason: m.reason, explanation: m.summary, recommendedAction: m.action.autoFixable ? m.actionLabel : 'Manual review' })),
    fixPolicy: FIX_POLICY,
  };
}

function label(resource: string, tier?: string) {
  return tier ? `${tier} ${resource}` : resource;
}
