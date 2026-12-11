import { describe, it, expect } from 'vitest';
import { parseCsv } from '../src/import/csv';
import { parseAccess, parseCatalog, parsePayments } from '../src/import/parse';
import { exampleCsv } from '../src/import/examples';
import { reconcile } from '../src/engine/reconcile';

describe('CSV reader', () => {
  it('reads quoted fields, escaped quotes, Windows line ends, a BOM and blank lines', () => {
    const rows = parseCsv('﻿name,note\r\n"Rivera, Alex","said ""hi"""\r\n\r\nKim,plain\n');
    expect(rows).toEqual([
      { line: 1, cells: ['name', 'note'] },
      { line: 2, cells: ['Rivera, Alex', 'said "hi"'] },
      { line: 4, cells: ['Kim', 'plain'] },
    ]);
  });

  it('reads semicolon-separated files from spreadsheet exports', () => {
    expect(parseCsv('a;b\n1;2').map((r) => r.cells)).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('payments', () => {
  it('turns rows into payments: amounts in cents, dates in ISO, emails in lower case', () => {
    const r = parsePayments('ID,Payer Email,Payer Name,SKU,Amount,Currency,Paid At,Status,Period End\n'
      + 'p1,Kim.Sato@Example.org,Kim Sato,pro-monthly,$12.50,usd,2026-12-01,succeeded,2026-12-31\n');
    expect(r.errors).toEqual([]);
    expect(r.items).toEqual([{
      id: 'p1', payerEmail: 'kim.sato@example.org', payerName: 'Kim Sato', sku: 'pro-monthly', amount: 1250,
      currency: 'USD', paidAt: '2026-12-01T00:00:00Z', status: 'paid', periodEnd: '2026-12-31T00:00:00Z',
    }]);
  });

  it('reports every bad row with its line number and imports nothing from it', () => {
    const r = parsePayments('payer_email,sku,amount,paid_at,status\n'
      + 'not-an-email,pro,10,2026-12-01,paid\n'
      + 'a@example.org,pro,ten,2026-12-01,paid\n'
      + 'b@example.org,pro,10,yesterday,paid\n'
      + 'c@example.org,pro,10,2026-12-01,pending\n'
      + 'd@example.org,,10,2026-12-01,paid\n');
    expect(r.items).toEqual([]);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3, 4, 5, 6]);
    expect(r.errors[0].message).toMatch(/email/i);
  });

  it('says which required columns are missing', () => {
    const r = parsePayments('email,product\nx@example.org,pro\n');
    expect(r.errors[0]).toMatchObject({ line: 1 });
    expect(r.errors[0].message).toMatch(/payer_email.*sku.*amount.*paid_at/);
  });

  it('gives rows without an id a stable one', () => {
    const text = 'payer_email,sku,amount,paid_at\na@example.org,pro,10,2026-12-01\n';
    expect(parsePayments(text).items[0].id).toBe(parsePayments(text).items[0].id);
  });
});

describe('customers and access', () => {
  it('builds accounts by email and access records; a row without resource is a customer with no access', () => {
    const r = parseAccess('email,name,resource,tier,granted_at,expires_at\n'
      + 'Rafael.Ortiz@example.org,Rafael Ortiz,editor,pro,2026-11-01,2027-01-01\n'
      + 'rafael.ortiz@example.org,,presets:film,,2026-11-02,\n'
      + 'kim.sato@example.org,Kim Sato,,,,\n');
    expect(r.errors).toEqual([]);
    expect(r.accounts).toHaveLength(2);
    expect(r.accounts[0]).toMatchObject({ email: 'rafael.ortiz@example.org', name: 'Rafael Ortiz' });
    expect(r.grants).toHaveLength(2);
    expect(r.grants.every((g) => g.accountId === r.accounts[0].id)).toBe(true);
    expect(r.grants[0]).toMatchObject({ resource: 'editor', tier: 'pro', expiresAt: '2027-01-01T00:00:00Z' });
    expect(r.grants[1].expiresAt).toBeUndefined();
  });
});

describe('catalog', () => {
  it('groups rows by product and orders plan tiers by monthly price', () => {
    const r = parseCatalog('sku,name,kind,resource,tier,monthly_price,currency\n'
      + 'team-monthly,Team plan,subscription,editor,team,29.00,USD\n'
      + 'pro-monthly,Pro plan,subscription,editor,pro,12.00,USD\n'
      + 'bundle,Bundle,one_time,presets:film,,,USD\n'
      + 'bundle,Bundle,one_time,presets:portrait,,,USD\n');
    expect(r.errors).toEqual([]);
    expect(r.catalog.items.map((i) => i.sku)).toEqual(['team-monthly', 'pro-monthly', 'bundle']);
    expect(r.catalog.items[2].grants).toEqual([{ resource: 'presets:film' }, { resource: 'presets:portrait' }]);
    expect(r.catalog.tierOrder).toEqual({ editor: ['pro', 'team'] });
  });

  it('rejects an unknown product kind', () => {
    expect(parseCatalog('sku,name,kind,resource\nx,X,lifetime,editor\n').errors[0]).toMatchObject({ line: 2 });
  });
});

describe('example files', () => {
  it('produce a real mix of mismatches through the engine', () => {
    const now = new Date('2026-12-12T10:00:00Z');
    const catalog = parseCatalog(exampleCsv('catalog', now));
    const payments = parsePayments(exampleCsv('payments', now));
    const access = parseAccess(exampleCsv('access', now));
    expect([catalog.errors, payments.errors, access.errors]).toEqual([[], [], []]);
    const r = reconcile({
      catalog: catalog.catalog, payments: payments.items, accounts: access.accounts, grants: access.grants,
      now: now.toISOString(),
    });
    expect(r.mismatches.map((m) => m.reason).sort()).toEqual([
      'NOT_GRANTED', 'NO_PAYMENT', 'REFUNDED', 'SUBSCRIPTION_EXPIRED', 'WRONG_TIER_LOWER',
    ]);
  });
});
