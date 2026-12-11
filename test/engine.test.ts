import { describe, it, expect } from 'vitest';
import { reconcile } from '../src/engine/reconcile';
import type { Catalog, EngineInput, Payment, Grant, Account } from '../src/engine/types';

// All data is fictional.
const NOW = '2026-12-10T12:00:00Z';

const catalog: Catalog = {
  items: [
    { sku: 'plan-basic-monthly', name: 'Basic plan (monthly)', kind: 'subscription', grants: [{ resource: 'platform', tier: 'basic' }], monthlyPrice: 1000, currency: 'USD' },
    { sku: 'plan-premium-monthly', name: 'Premium plan (monthly)', kind: 'subscription', grants: [{ resource: 'platform', tier: 'premium' }], monthlyPrice: 3000, currency: 'USD' },
    { sku: 'course-typescript', name: 'TypeScript course', kind: 'one_time', grants: [{ resource: 'course:typescript' }], currency: 'USD' },
  ],
  tierOrder: { platform: ['basic', 'premium'] },
};

const alex: Account = { id: 'acc-alex', email: 'alex@example.com', name: 'Alex Rivera' };

function pay(p: Partial<Payment> & Pick<Payment, 'id' | 'sku'>): Payment {
  return { payerEmail: 'alex@example.com', amount: 3000, currency: 'USD', paidAt: '2026-12-01T00:00:00Z', status: 'paid', ...p };
}
function grant(g: Partial<Grant> & Pick<Grant, 'id' | 'resource'>): Grant {
  return { accountId: 'acc-alex', grantedAt: '2026-12-01T00:05:00Z', ...g };
}
function input(over: Partial<EngineInput>): EngineInput {
  return { payments: [], catalog, accounts: [alex], grants: [], now: NOW, ...over };
}

describe('scenario 1: paid, access not granted', () => {
  it('reports under-entitlement with a GRANT action', () => {
    const r = reconcile(input({ payments: [pay({ id: 'pay-1', sku: 'plan-premium-monthly', periodEnd: '2027-01-01T00:00:00Z' })] }));
    expect(r.mismatches).toHaveLength(1);
    const m = r.mismatches[0];
    expect(m.direction).toBe('under');
    expect(m.reason).toBe('NOT_GRANTED');
    expect(m.accountId).toBe('acc-alex');
    expect(m.action).toMatchObject({ type: 'GRANT', resource: 'platform', tier: 'premium', expiresAt: '2027-01-01T00:00:00Z', autoFixable: true });
    expect(m.evidence.paymentIds).toEqual(['pay-1']);
    expect(m.paidAmountAffected).toBe(3000);
  });
});

describe('scenario 2: wrong tier', () => {
  it('paid Premium, got Basic -> under, CHANGE_TIER to premium', () => {
    const r = reconcile(input({
      payments: [pay({ id: 'pay-1', sku: 'plan-premium-monthly', periodEnd: '2027-01-01T00:00:00Z' })],
      grants: [grant({ id: 'g-1', resource: 'platform', tier: 'basic', expiresAt: '2027-01-01T00:00:00Z' })],
    }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ direction: 'under', reason: 'WRONG_TIER_LOWER' });
    expect(r.mismatches[0].action).toMatchObject({ type: 'CHANGE_TIER', grantId: 'g-1', tier: 'premium', autoFixable: true });
    expect(r.mismatches[0].evidence.grantIds).toEqual(['g-1']);
  });

  it('paid Basic, got Premium -> over, revenue at risk is the price difference', () => {
    const r = reconcile(input({
      payments: [pay({ id: 'pay-1', sku: 'plan-basic-monthly', amount: 1000, periodEnd: '2027-01-01T00:00:00Z' })],
      grants: [grant({ id: 'g-1', resource: 'platform', tier: 'premium', expiresAt: '2027-01-01T00:00:00Z' })],
    }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ direction: 'over', reason: 'WRONG_TIER_HIGHER', monthlyRevenueAtRisk: 2000 });
    expect(r.mismatches[0].action).toMatchObject({ type: 'CHANGE_TIER', grantId: 'g-1', tier: 'basic' });
  });
});

describe('scenario 3: subscription expired, access remains', () => {
  const data = {
    payments: [pay({ id: 'pay-1', sku: 'plan-premium-monthly', paidAt: '2026-10-01T00:00:00Z', periodEnd: '2026-11-01T00:00:00Z' })],
    grants: [grant({ id: 'g-1', resource: 'platform', tier: 'premium' })],
  };

  it('reports over-entitlement with REVOKE and monthly revenue at risk', () => {
    const r = reconcile(input(data));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ direction: 'over', reason: 'SUBSCRIPTION_EXPIRED', monthlyRevenueAtRisk: 3000 });
    expect(r.mismatches[0].action).toMatchObject({ type: 'REVOKE', grantId: 'g-1', autoFixable: true });
    expect(r.mismatches[0].evidence).toMatchObject({ paymentIds: ['pay-1'], grantIds: ['g-1'] });
    expect(r.totals.monthlyRevenueAtRisk).toEqual({ USD: 3000 });
  });

  it('respects the grace period', () => {
    const r = reconcile(input({ ...data, graceDays: 45 }));
    expect(r.mismatches).toHaveLength(0);
  });
});

describe('scenario 4: refunded, access remains', () => {
  it('reports over-entitlement with REVOKE', () => {
    const r = reconcile(input({
      payments: [pay({ id: 'pay-1', sku: 'course-typescript', amount: 4900, status: 'refunded', refundedAt: '2026-12-05T00:00:00Z' })],
      grants: [grant({ id: 'g-1', resource: 'course:typescript' })],
    }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ direction: 'over', reason: 'REFUNDED', oneTimeRevenueAtRisk: 4900 });
    expect(r.mismatches[0].action).toMatchObject({ type: 'REVOKE', grantId: 'g-1' });
    expect(r.mismatches[0].evidence.paymentIds).toEqual(['pay-1']);
  });
});

describe('scenario 5: paid from another email', () => {
  it('reports identity mismatch that is never auto-fixed, with candidate accounts', () => {
    const r = reconcile(input({
      payments: [pay({ id: 'pay-1', sku: 'plan-premium-monthly', payerEmail: 'alex.personal@example.net', payerName: 'Alex Rivera', periodEnd: '2027-01-01T00:00:00Z' })],
    }));
    expect(r.mismatches).toHaveLength(1);
    const m = r.mismatches[0];
    expect(m).toMatchObject({ direction: 'under', reason: 'IDENTITY_MISMATCH', email: 'alex.personal@example.net' });
    expect(m.accountId).toBeUndefined();
    expect(m.action).toMatchObject({ type: 'MANUAL_REVIEW', autoFixable: false });
    expect(m.candidateAccountIds).toEqual(['acc-alex']);
  });
});

describe('scenario 5 after a person verified the identity', () => {
  it('treats a linked payer email as the account and recommends a normal GRANT', () => {
    const r = reconcile(input({
      payments: [pay({ id: 'pay-1', sku: 'plan-premium-monthly', payerEmail: 'Alex.Personal@example.net', periodEnd: '2027-01-01T00:00:00Z' })],
      identityLinks: { 'alex.personal@example.net': 'acc-alex' },
    }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ reason: 'NOT_GRANTED', accountId: 'acc-alex' });
    expect(r.mismatches[0].action).toMatchObject({ type: 'GRANT', autoFixable: true });
  });

  it('ignores links to accounts that do not exist', () => {
    const r = reconcile(input({
      payments: [pay({ id: 'pay-1', sku: 'plan-premium-monthly', payerEmail: 'x@example.net', periodEnd: '2027-01-01T00:00:00Z' })],
      identityLinks: { 'x@example.net': 'acc-missing' },
    }));
    expect(r.mismatches[0].reason).toBe('IDENTITY_MISMATCH');
  });
});

describe('scenario 6: course bought, enrollment missing', () => {
  it('reports ENROLLMENT_MISSING with a lifetime GRANT', () => {
    const r = reconcile(input({ payments: [pay({ id: 'pay-1', sku: 'course-typescript', amount: 4900 })] }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ direction: 'under', reason: 'ENROLLMENT_MISSING', resource: 'course:typescript' });
    expect(r.mismatches[0].action).toMatchObject({ type: 'GRANT', resource: 'course:typescript', autoFixable: true });
    expect(r.mismatches[0].action.expiresAt).toBeUndefined();
  });
});

describe('scenario 7: renewed, access end date not moved', () => {
  it('reports EXPIRY_NOT_EXTENDED with EXTEND to the new period end', () => {
    const r = reconcile(input({
      payments: [
        pay({ id: 'pay-1', sku: 'plan-premium-monthly', paidAt: '2026-11-01T00:00:00Z', periodEnd: '2026-12-01T00:00:00Z' }),
        pay({ id: 'pay-2', sku: 'plan-premium-monthly', paidAt: '2026-12-01T00:00:00Z', periodEnd: '2027-01-01T00:00:00Z' }),
      ],
      grants: [grant({ id: 'g-1', resource: 'platform', tier: 'premium', expiresAt: '2026-12-01T00:00:00Z' })],
    }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ direction: 'under', reason: 'EXPIRY_NOT_EXTENDED' });
    expect(r.mismatches[0].action).toMatchObject({ type: 'EXTEND', grantId: 'g-1', expiresAt: '2027-01-01T00:00:00Z' });
    expect(r.mismatches[0].evidence.paymentIds).toEqual(['pay-2']);
  });
});

describe('access without any payment', () => {
  it('reports NO_PAYMENT over-entitlement', () => {
    const r = reconcile(input({ grants: [grant({ id: 'g-1', resource: 'platform', tier: 'premium' })] }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ direction: 'over', reason: 'NO_PAYMENT', monthlyRevenueAtRisk: 3000 });
  });

  it('ignores grants that already ended', () => {
    const r = reconcile(input({ grants: [grant({ id: 'g-1', resource: 'platform', tier: 'premium', expiresAt: '2026-11-01T00:00:00Z' })] }));
    expect(r.mismatches).toHaveLength(0);
  });
});

describe('no false positives', () => {
  it('returns nothing when paid and granted match', () => {
    const r = reconcile(input({
      payments: [
        pay({ id: 'pay-1', sku: 'plan-premium-monthly', periodEnd: '2027-01-01T00:00:00Z' }),
        pay({ id: 'pay-2', sku: 'course-typescript', amount: 4900 }),
      ],
      grants: [
        grant({ id: 'g-1', resource: 'platform', tier: 'premium', expiresAt: '2027-01-01T00:00:00Z' }),
        grant({ id: 'g-2', resource: 'course:typescript' }),
      ],
    }));
    expect(r.mismatches).toEqual([]);
    expect(r.totals).toEqual({ under: 0, over: 0, monthlyRevenueAtRisk: {}, oneTimeRevenueAtRisk: {} });
  });

  it('uses the highest paid tier when several subscriptions are active', () => {
    const r = reconcile(input({
      payments: [
        pay({ id: 'pay-1', sku: 'plan-basic-monthly', amount: 1000, periodEnd: '2027-01-01T00:00:00Z' }),
        pay({ id: 'pay-2', sku: 'plan-premium-monthly', periodEnd: '2027-01-01T00:00:00Z' }),
      ],
      grants: [grant({ id: 'g-1', resource: 'platform', tier: 'premium', expiresAt: '2027-01-01T00:00:00Z' })],
    }));
    expect(r.mismatches).toEqual([]);
  });

  it('matches emails case-insensitively', () => {
    const r = reconcile(input({
      payments: [pay({ id: 'pay-1', sku: 'course-typescript', payerEmail: '  Alex@Example.COM ', amount: 4900 })],
      grants: [grant({ id: 'g-1', resource: 'course:typescript' })],
    }));
    expect(r.mismatches).toEqual([]);
  });

  it('ignores payments for SKUs missing from the catalog', () => {
    const r = reconcile(input({ payments: [pay({ id: 'pay-1', sku: 'gift-card' })] }));
    expect(r.mismatches).toEqual([]);
  });
});

describe('stable ids and determinism', () => {
  const data = input({
    payments: [pay({ id: 'pay-1', sku: 'plan-premium-monthly', periodEnd: '2027-01-01T00:00:00Z' })],
    accounts: [alex, { id: 'acc-sam', email: 'sam@example.com' }],
    grants: [grant({ id: 'g-9', accountId: 'acc-sam', resource: 'platform', tier: 'basic' })],
  });

  it('gives the same ids and order on every run', () => {
    expect(reconcile(data)).toEqual(reconcile(data));
  });

  it('gives different ids for different situations', () => {
    const ids = reconcile(data).mismatches.map((m) => m.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('counts totals by direction', () => {
    expect(reconcile(data).totals).toMatchObject({ under: 1, over: 1, monthlyRevenueAtRisk: { USD: 1000 } });
  });
});

describe('two plans with different end dates are never merged', () => {
  // Premium until 31 Dec and Basic until 31 Mar must not become "Premium until 31 Mar".
  const payments = [
    pay({ id: 'pay-premium', sku: 'plan-premium-monthly', periodEnd: '2026-12-31T23:59:59Z' }),
    pay({ id: 'pay-basic', sku: 'plan-basic-monthly', amount: 1000, periodEnd: '2027-03-31T23:59:59Z' }),
  ];

  it('before 31 Dec: Premium, with the Premium payment\'s own end date', () => {
    const r = reconcile(input({ payments }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0].action).toMatchObject({ type: 'GRANT', tier: 'premium', expiresAt: '2026-12-31T23:59:59Z' });
    expect(r.mismatches[0].evidence.paymentIds).toEqual(['pay-premium']);
  });

  it('after 31 Dec: Premium access still active is over-entitlement, Basic until 31 Mar is expected', () => {
    const r = reconcile(input({
      payments,
      now: '2027-01-05T12:00:00Z',
      grants: [grant({ id: 'g-1', resource: 'platform', tier: 'premium', expiresAt: '2027-03-31T23:59:59Z' })],
    }));
    expect(r.mismatches).toHaveLength(1);
    expect(r.mismatches[0]).toMatchObject({ direction: 'over', reason: 'WRONG_TIER_HIGHER' });
    expect(r.mismatches[0].action).toMatchObject({ type: 'CHANGE_TIER', tier: 'basic', expiresAt: '2027-03-31T23:59:59Z' });
  });
});
