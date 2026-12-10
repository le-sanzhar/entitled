import { describe, it, expect, beforeEach } from 'vitest';
import { EntitledService } from '../src/backend/service';
import { DemoServiceAdapter } from '../src/backend/adapter';
import { memoryStore, type Store } from '../src/backend/store';

const START = new Date('2026-12-10T12:00:00Z');

let store: Store;
let now: Date;
let svc: EntitledService;
let adapter: DemoServiceAdapter;

beforeEach(async () => {
  store = memoryStore();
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
    expect(await svc.applyFix(m.id, 'user-1', false)).toMatchObject({ status: 'refused' });
  });

  it('grants access once, logs who did it and on which evidence', async () => {
    const m = await find('NOT_GRANTED');
    const r = await svc.applyFix(m.id, 'user-1', true);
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
    const [a, b] = await Promise.all([svc.applyFix(m.id, 'user-1', true), svc.applyFix(m.id, 'user-1', true)]);
    expect([a.status, b.status]).toContain('applied');
    expect((await svc.applyFix(m.id, 'user-1', true)).status).toBe('already_applied');
    expect((await adapter.getGrants()).length).toBe(before + 1);
    now = new Date(START.getTime() + 5 * 60_000);
    expect((await svc.applyFix(m.id, 'user-1', true)).status).toBe('already_resolved');
  });

  it('never auto-fixes a payment from another email', async () => {
    const m = await find('IDENTITY_MISMATCH');
    expect(await svc.applyFix(m.id, 'user-1', true)).toMatchObject({ status: 'refused' });
    expect(await svc.audit()).toEqual([]);
  });

  it('links a verified payer email to an account, then allows the grant', async () => {
    const m = await find('IDENTITY_MISMATCH');
    const jordan = (await adapter.listAccounts()).find((a) => a.email === 'jordan.lee@example.com')!;
    expect(await svc.linkIdentity(m.id, jordan.id, 'user-1', false)).toMatchObject({ status: 'refused' });
    expect(await svc.linkIdentity(m.id, 'acct_unknown', 'user-1', true)).toMatchObject({ status: 'refused' });
    expect((await svc.linkIdentity(m.id, jordan.id, 'user-1', true)).status).toBe('applied');
    const v = await svc.customer('jordan.lee@example.com');
    expect(v.mismatches.map((x) => x.reason)).toEqual(['NOT_GRANTED']);
    expect((await svc.applyFix(v.mismatches[0].id, 'user-1', true)).status).toBe('applied');
    expect((await svc.customer('jordan.lee@example.com')).granted).toMatchObject([{ resource: 'platform', tier: 'premium' }]);
    expect((await svc.audit()).map((e) => e.action.type)).toEqual(['GRANT', 'LINK_IDENTITY']);
  });

  it('revokes access after a refund', async () => {
    const m = await find('REFUNDED');
    expect((await svc.applyFix(m.id, 'user-1', true)).status).toBe('applied');
    expect((await svc.customer('lena.novak@example.com')).granted).toEqual([]);
  });

  it('extends access after a renewal and upgrades the wrong tier', async () => {
    const ext = await find('EXPIRY_NOT_EXTENDED');
    const up = await find('WRONG_TIER_LOWER');
    await svc.applyFix(ext.id, 'user-1', true);
    await svc.applyFix(up.id, 'user-1', true);
    const reasons = (await svc.overview()).result.mismatches.map((m) => m.reason);
    expect(reasons).not.toContain('EXPIRY_NOT_EXTENDED');
    expect(reasons).not.toContain('WRONG_TIER_LOWER');
  });
});
