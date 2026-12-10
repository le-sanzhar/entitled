// Demo dataset: fictional customers of a fictional online course platform.
// Dates are relative to "now" so the demo stays valid whenever it is loaded.
// Every scenario from the spec fires exactly once; several customers are clean.

import type { Account, Catalog, Grant, Payment } from '../engine/types';

export interface DemoData {
  catalog: Catalog;
  payments: Payment[];
  accounts: Account[];
  grants: Grant[];
}

export const DEMO_CATALOG: Catalog = {
  items: [
    { sku: 'plan-basic-monthly', name: 'Basic plan (monthly)', kind: 'subscription', grants: [{ resource: 'platform', tier: 'basic' }], monthlyPrice: 1900, currency: 'USD' },
    { sku: 'plan-premium-monthly', name: 'Premium plan (monthly)', kind: 'subscription', grants: [{ resource: 'platform', tier: 'premium' }], monthlyPrice: 4900, currency: 'USD' },
    { sku: 'course-typescript', name: 'TypeScript for Teams (course)', kind: 'one_time', grants: [{ resource: 'course:typescript' }], currency: 'USD' },
    { sku: 'course-data-analytics', name: 'Data Analytics Bootcamp (course)', kind: 'one_time', grants: [{ resource: 'course:data-analytics' }], currency: 'USD' },
  ],
  tierOrder: { platform: ['basic', 'premium'] },
};

const DAY = 24 * 60 * 60 * 1000;

export function buildDemoData(now: Date): DemoData {
  const at = (days: number) => new Date(now.getTime() + days * DAY).toISOString().replace(/\.\d{3}Z$/, 'Z');
  const accounts: Account[] = [];
  const payments: Payment[] = [];
  const grants: Grant[] = [];
  let n = 0;
  const id = (p: string) => `${p}_${String(++n).padStart(3, '0')}`;

  const account = (name: string, email: string) => {
    const a = { id: id('acct'), name, email };
    accounts.push(a);
    return a;
  };
  const premium = (email: string, name: string, paidDaysAgo: number, status: Payment['status'] = 'paid', extra: Partial<Payment> = {}) => {
    const p: Payment = { id: id('pay'), payerEmail: email, payerName: name, sku: 'plan-premium-monthly', amount: 4900, currency: 'USD', paidAt: at(-paidDaysAgo), periodEnd: at(30 - paidDaysAgo), status, ...extra };
    payments.push(p);
    return p;
  };
  const basic = (email: string, name: string, paidDaysAgo: number) => {
    const p: Payment = { id: id('pay'), payerEmail: email, payerName: name, sku: 'plan-basic-monthly', amount: 1900, currency: 'USD', paidAt: at(-paidDaysAgo), periodEnd: at(30 - paidDaysAgo), status: 'paid' };
    payments.push(p);
    return p;
  };
  const course = (email: string, name: string, sku: string, amount: number, paidDaysAgo: number, extra: Partial<Payment> = {}) => {
    const p: Payment = { id: id('pay'), payerEmail: email, payerName: name, sku, amount, currency: 'USD', paidAt: at(-paidDaysAgo), status: 'paid', ...extra };
    payments.push(p);
    return p;
  };
  const grant = (accountId: string, resource: string, tier: string | undefined, grantedDaysAgo: number, expiresInDays?: number) => {
    grants.push({ id: id('grant'), accountId, resource, tier, grantedAt: at(-grantedDaysAgo), expiresAt: expiresInDays === undefined ? undefined : at(expiresInDays) });
  };

  // 1. Paid Premium, access never granted.
  account('Alex Rivera', 'alex.rivera@example.com');
  premium('alex.rivera@example.com', 'Alex Rivera', 2);

  // 2. Paid Premium, got Basic.
  const maria = account('Maria Chen', 'maria.chen@example.com');
  premium('maria.chen@example.com', 'Maria Chen', 5);
  grant(maria.id, 'platform', 'basic', 5, 25);

  // 3. Subscription ended 10 days ago, Premium access still active (no end date set).
  const tom = account('Tom Becker', 'tom.becker@example.com');
  premium('tom.becker@example.com', 'Tom Becker', 40);
  grant(tom.id, 'platform', 'premium', 40);

  // 4. Course refunded, enrollment still active.
  const lena = account('Lena Novak', 'lena.novak@example.com');
  course('lena.novak@example.com', 'Lena Novak', 'course-typescript', 14900, 12, { status: 'refunded', refundedAt: at(-3) });
  grant(lena.id, 'course:typescript', undefined, 12);

  // 5. Paid from a personal email; the account uses a work email.
  account('Jordan Lee', 'jordan.lee@example.com');
  premium('j.lee.personal@example.net', 'Jordan Lee', 1);

  // 6. Course bought, LMS enrollment failed.
  account('Priya Shah', 'priya.shah@example.com');
  course('priya.shah@example.com', 'Priya Shah', 'course-data-analytics', 19900, 4);

  // 7. Renewed yesterday, access end date not moved (ended yesterday).
  const omar = account('Omar Haddad', 'omar.haddad@example.com');
  premium('omar.haddad@example.com', 'Omar Haddad', 31);
  premium('omar.haddad@example.com', 'Omar Haddad', 1);
  grant(omar.id, 'platform', 'premium', 31, -1);

  // 2b. Pays for Basic, has Premium (over-entitlement).
  const sofia = account('Sofia Rossi', 'sofia.rossi@example.com');
  basic('sofia.rossi@example.com', 'Sofia Rossi', 8);
  grant(sofia.id, 'platform', 'premium', 8, 22);

  // Access with no payment at all (e.g. a trial that was never closed).
  const daniel = account('Daniel Kim', 'daniel.kim@example.com');
  grant(daniel.id, 'platform', 'premium', 60);

  // Clean customers: everything matches.
  const emma = account('Emma Wilson', 'emma.wilson@example.com');
  premium('emma.wilson@example.com', 'Emma Wilson', 3);
  grant(emma.id, 'platform', 'premium', 3, 27);

  const lucas = account('Lucas Martin', 'lucas.martin@example.com');
  basic('lucas.martin@example.com', 'Lucas Martin', 15);
  grant(lucas.id, 'platform', 'basic', 15, 15);
  course('lucas.martin@example.com', 'Lucas Martin', 'course-typescript', 14900, 20);
  grant(lucas.id, 'course:typescript', undefined, 20);

  const nina = account('Nina Petrova', 'nina.petrova@example.com');
  course('nina.petrova@example.com', 'Nina Petrova', 'course-data-analytics', 19900, 9);
  grant(nina.id, 'course:data-analytics', undefined, 9);

  return { catalog: DEMO_CATALOG, payments, accounts, grants };
}
