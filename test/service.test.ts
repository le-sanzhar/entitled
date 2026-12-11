import { describe, it, expect, beforeEach } from 'vitest';
import { EntitledService } from '../src/backend/service';
import { DemoServiceAdapter } from '../src/backend/adapter';
import { exampleCsv } from '../src/import/examples';
import { memoryStore, setList, KEYS, KVS_MAX_VALUE_BYTES, type Store } from '../src/backend/store';

const START = new Date('2026-12-10T12:00:00Z');
const ADMIN = { accountId: 'user-1', isAdmin: true };
const AGENT = { accountId: 'user-2', isAdmin: false };

let store: Store;
let now: Date;
let svc: EntitledService;
let adapter: DemoServiceAdapter;

beforeEach(async () => {
  store = memoryStore({ maxValueBytes: KVS_MAX_VALUE_BYTES });
  now = new Date(START);
  adapter = new DemoServiceAdapter(store);
  svc = new EntitledService(store, adapter, () => now);
  await svc.loadDemo();
});

const find = async (reason: string) => (await svc.overview()).result.mismatches.find((m) => m.reason === reason)!;

describe('demo data', () => {
  it('fires every scenario exactly once through the real engine', async () => {
    const { result } = await svc.overview();
    const reasons = result.mismatches.map((m) => m.reason).sort();
    expect(reasons).toEqual([
      'ENROLLMENT_MISSING', 'EXPIRY_NOT_EXTENDED', 'IDENTITY_MISMATCH', 'NOT_GRANTED', 'NO_PAYMENT',
      'REFUNDED', 'SUBSCRIPTION_EXPIRED', 'WRONG_TIER_HIGHER', 'WRONG_TIER_LOWER',
    ]);
    expect(result.totals.under).toBe(5);
    expect(result.totals.over).toBe(4);
  });

  it('leaves clean customers alone', async () => {
    for (const email of ['emma.wilson@example.com', 'lucas.martin@example.com', 'nina.petrova@example.com']) {
      expect((await svc.customer(email)).mismatches).toEqual([]);
    }
  });

  it('reset removes everything', async () => {
    await svc.resetDemo();
    const { result, counts } = await svc.overview();
    expect(result.mismatches).toEqual([]);
    expect(counts.payments).toBe(0);
  });
});

describe('customer view', () => {
  it('shows paid, should have and granted for a customer', async () => {
    const v = await svc.customer('Alex.Rivera@example.com');
    expect(v.paid).toHaveLength(1);
    expect(v.shouldHave).toMatchObject([{ resource: 'platform', tier: 'premium' }]);
    expect(v.granted).toEqual([]);
    expect(v.mismatches.map((m) => m.reason)).toEqual(['NOT_GRANTED']);
    expect(v.mismatches[0].actionLabel).toBe('Grant Premium platform access');
  });

  it('names the account a payment from another email may belong to', async () => {
    const m = await find('IDENTITY_MISMATCH');
    expect(m.candidates).toEqual([expect.objectContaining({ email: 'jordan.lee@example.com' })]);
  });

  it('works with more data than fits in one storage value', async () => {
    const payments = Array.from({ length: 4000 }, (_, i) => ({
      id: `pay_big_${i}`, payerEmail: `buyer.${i}@example.com`, payerName: `Buyer ${i}`, sku: 'course-typescript',
      amount: 14900, currency: 'USD', paidAt: '2026-11-01T00:00:00Z', status: 'paid' as const,
    }));
    await setList(store, KEYS.payments, payments);
    const { counts, result } = await svc.overview();
    expect(counts.payments).toBe(4000);
    expect(result.totals.under).toBe(4000);
    expect((await svc.customer('buyer.3999@example.com')).paid).toHaveLength(1);
  });

  it('shows a payment from another email to the account owner', async () => {
    const v = await svc.customer('jordan.lee@example.com');
    expect(v.mismatches.map((m) => m.reason)).toEqual(['IDENTITY_MISMATCH']);
  });

  it('reports unknown customers', async () => {
    expect((await svc.customer('nobody@example.org')).known).toBe(false);
  });
});

describe('fixes', () => {
  it('refuses without human confirmation', async () => {
    const m = await find('NOT_GRANTED');
    expect(await svc.applyFix(m.id, ADMIN, false)).toMatchObject({ status: 'refused' });
  });

  it('grants access once, logs who did it and on which evidence', async () => {
    const m = await find('NOT_GRANTED');
    const r = await svc.applyFix(m.id, ADMIN, true);
    expect(r.status).toBe('applied');
    const v = await svc.customer('alex.rivera@example.com');
    expect(v.granted).toMatchObject([{ resource: 'platform', tier: 'premium' }]);
    expect(v.mismatches).toEqual([]);
    const [entry] = await svc.audit();
    expect(entry).toMatchObject({ actorAccountId: 'user-1', mismatchId: m.id, reason: 'NOT_GRANTED', evidence: m.evidence });
  });

  it('is idempotent: a double click never double-grants', async () => {
    const m = await find('NOT_GRANTED');
    const before = (await adapter.getGrants()).length;
    const [a, b] = await Promise.all([svc.applyFix(m.id, ADMIN, true), svc.applyFix(m.id, ADMIN, true)]);
    expect([a.status, b.status].sort()).toEqual(['already_applied', 'applied']);
    expect(await svc.audit()).toHaveLength(1);
    expect((await svc.applyFix(m.id, ADMIN, true)).status).toBe('already_applied');
    expect((await adapter.getGrants()).length).toBe(before + 1);
    now = new Date(START.getTime() + 5 * 60_000);
    expect((await svc.applyFix(m.id, ADMIN, true)).status).toBe('already_resolved');
  });

  it('two different fixes at the same time both land: no lost update', async () => {
    const grant = await find('NOT_GRANTED');
    const enroll = await find('ENROLLMENT_MISSING');
    const before = (await adapter.getGrants()).length;
    const results = await Promise.all([svc.applyFix(grant.id, ADMIN, true), svc.applyFix(enroll.id, ADMIN, true)]);
    expect(results.map((r) => r.status)).toEqual(['applied', 'applied']);
    expect((await adapter.getGrants()).length).toBe(before + 2);
    expect(await svc.audit()).toHaveLength(2);
  });

  it('support agents cannot apply fixes until an admin allows it', async () => {
    const m = await find('NOT_GRANTED');
    expect(await svc.applyFix(m.id, AGENT, true)).toMatchObject({ status: 'refused', message: expect.stringMatching(/administrator/i) });
    expect(await svc.saveSettings({ agentsCanFix: true }, AGENT)).toMatchObject({ status: 'refused' });
    expect(await svc.audit()).toEqual([]);
    expect(await svc.saveSettings({ agentsCanFix: true }, ADMIN)).toMatchObject({ status: 'saved' });
    expect((await svc.settings()).agentsCanFix).toBe(true);
    expect((await svc.applyFix(m.id, AGENT, true)).status).toBe('applied');
    expect((await svc.audit())[0].actorAccountId).toBe('user-2');
  });

  it('only admins load or reset data', async () => {
    expect(await svc.authorize('manageData', AGENT)).toMatch(/administrator/i);
    expect(await svc.authorize('manageData', ADMIN)).toBeUndefined();
  });

  it('never auto-fixes a payment from another email', async () => {
    const m = await find('IDENTITY_MISMATCH');
    expect(await svc.applyFix(m.id, ADMIN, true)).toMatchObject({ status: 'refused' });
    expect(await svc.audit()).toEqual([]);
  });

  it('links a verified payer email to an account, then allows the grant', async () => {
    const m = await find('IDENTITY_MISMATCH');
    const jordan = (await adapter.listAccounts()).find((a) => a.email === 'jordan.lee@example.com')!;
    expect(await svc.linkIdentity(m.id, jordan.id, ADMIN, false)).toMatchObject({ status: 'refused' });
    expect(await svc.linkIdentity(m.id, 'acct_unknown', ADMIN, true)).toMatchObject({ status: 'refused' });
    expect((await svc.linkIdentity(m.id, jordan.id, ADMIN, true)).status).toBe('applied');
    const v = await svc.customer('jordan.lee@example.com');
    expect(v.mismatches.map((x) => x.reason)).toEqual(['NOT_GRANTED']);
    expect((await svc.applyFix(v.mismatches[0].id, ADMIN, true)).status).toBe('applied');
    expect((await svc.customer('jordan.lee@example.com')).granted).toMatchObject([{ resource: 'platform', tier: 'premium' }]);
    expect((await svc.audit()).map((e) => e.action.type)).toEqual(['GRANT', 'LINK_IDENTITY']);
  });

  it('revokes access after a refund', async () => {
    const m = await find('REFUNDED');
    expect((await svc.applyFix(m.id, ADMIN, true)).status).toBe('applied');
    expect((await svc.customer('lena.novak@example.com')).granted).toEqual([]);
  });

  it('extends access after a renewal and upgrades the wrong tier', async () => {
    const ext = await find('EXPIRY_NOT_EXTENDED');
    const up = await find('WRONG_TIER_LOWER');
    await svc.applyFix(ext.id, ADMIN, true);
    await svc.applyFix(up.id, ADMIN, true);
    const reasons = (await svc.overview()).result.mismatches.map((m) => m.reason);
    expect(reasons).not.toContain('EXPIRY_NOT_EXTENDED');
    expect(reasons).not.toContain('WRONG_TIER_LOWER');
  });
});

describe('import', () => {
  const NOW_EXAMPLES = () => now;

  it('only admins import, and a preview changes nothing', async () => {
    const text = exampleCsv('payments', NOW_EXAMPLES());
    expect(await svc.importData('payments', text, AGENT, true)).toMatchObject({ status: 'refused' });
    const preview = await svc.importData('payments', text, ADMIN, false);
    expect(preview).toMatchObject({ status: 'preview', counts: { payments: 5 } });
    expect((await svc.overview()).counts.payments).toBe(13);
  });

  it('refuses a file with errors and keeps the current data', async () => {
    const r = await svc.importData('payments', 'payer_email,sku,amount,paid_at\nbad,pro,1,2026-12-01\n', ADMIN, true);
    expect(r).toMatchObject({ status: 'invalid' });
    expect((await svc.overview()).counts.payments).toBe(13);
  });

  it('imports catalog, payments and access, then the engine runs on them', async () => {
    for (const kind of ['catalog', 'payments', 'access'] as const) {
      expect(await svc.importData(kind, exampleCsv(kind, now), ADMIN, true)).toMatchObject({ status: 'imported' });
    }
    const { result, meta, counts } = await svc.overview();
    expect(counts).toMatchObject({ payments: 5, products: 3 });
    expect(meta.demoLoadedAt).toBeUndefined();
    expect(meta.importedAt).toBeDefined();
    expect(result.mismatches.map((m) => m.reason).sort()).toEqual([
      'NOT_GRANTED', 'NO_PAYMENT', 'REFUNDED', 'SUBSCRIPTION_EXPIRED', 'WRONG_TIER_LOWER',
    ]);
    expect(result.mismatches.find((m) => m.reason === 'REFUNDED')!.actionLabel).toBe('Remove Film Preset Pack access');
  });

  it('a fix on demo data changes access: it is not marked as recorded only', async () => {
    const m = await find('NOT_GRANTED');
    const r = await svc.applyFix(m.id, ADMIN, true);
    expect(r.status).toBe('applied');
    expect(r.status === 'applied' && r.entry.recordedOnly).toBeFalsy();
  });

  it('a fix on imported data is recorded, not verified: the next import of the same access export brings it back', async () => {
    for (const kind of ['catalog', 'payments', 'access'] as const) {
      await svc.importData(kind, exampleCsv(kind, now), ADMIN, true);
    }
    const m = await find('NOT_GRANTED');
    const r = await svc.applyFix(m.id, ADMIN, true);
    expect(r).toMatchObject({ status: 'applied', entry: { recordedOnly: true } });
    expect((await svc.overview()).result.mismatches.find((x) => x.id === m.id)).toBeUndefined();
    // Nobody changed the real system: re-importing its access export shows the mismatch again.
    await svc.importData('access', exampleCsv('access', now), ADMIN, true);
    expect((await svc.overview()).result.mismatches.find((x) => x.id === m.id)).toBeDefined();
  });

  it('warns about products missing from the catalog and gives subscriptions without an end one month', async () => {
    const r = await svc.importData('payments',
      'payer_email,sku,amount,paid_at\nnew@example.org,plan-premium-monthly,49,2026-12-01\nx@example.org,mystery,5,2026-12-01\n',
      ADMIN, true);
    expect(r.status).toBe('imported');
    expect(r.warnings?.join(' ')).toMatch(/mystery/);
    const v = await svc.customer('new@example.org');
    expect(v.paid[0].periodEnd).toBe('2027-01-01T00:00:00Z');
  });
});
