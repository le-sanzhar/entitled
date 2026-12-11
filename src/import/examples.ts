// Example CSV files for the import dialog: a fictional photo-editing app with plans and a preset pack.
// Dates are relative to "now" so the example always shows the same kinds of mismatches.

export type ImportKind = 'catalog' | 'payments' | 'access';

const DAY = 24 * 60 * 60 * 1000;

export function exampleCsv(kind: ImportKind, now: Date): string {
  const d = (days: number) => new Date(now.getTime() + days * DAY).toISOString().slice(0, 10);
  switch (kind) {
    case 'catalog':
      return [
        'sku,name,kind,resource,tier,monthly_price,currency',
        'pro-monthly,Pro plan (monthly),subscription,editor,pro,12.00,USD',
        'team-monthly,Team plan (monthly),subscription,editor,team,29.00,USD',
        'film-presets,Film Preset Pack,one_time,presets:film,,,USD',
      ].join('\n');
    case 'payments':
      return [
        'id,payer_email,payer_name,sku,amount,currency,paid_at,status,period_end',
        `ord_1001,kim.sato@example.org,Kim Sato,pro-monthly,12.00,USD,${d(-3)},paid,${d(27)}`,
        `ord_1002,rafael.ortiz@example.org,Rafael Ortiz,team-monthly,29.00,USD,${d(-8)},paid,${d(22)}`,
        `ord_1003,ana.costa@example.org,Ana Costa,film-presets,39.00,USD,${d(-20)},refunded,`,
        `ord_1004,lee.park@example.org,Lee Park,pro-monthly,12.00,USD,${d(-45)},paid,${d(-15)}`,
        `ord_1005,sam.wright@example.org,Sam Wright,pro-monthly,12.00,USD,${d(-5)},paid,${d(25)}`,
      ].join('\n');
    case 'access':
      return [
        'email,name,resource,tier,granted_at,expires_at',
        'kim.sato@example.org,Kim Sato,,,,',
        `rafael.ortiz@example.org,Rafael Ortiz,editor,pro,${d(-8)},${d(22)}`,
        `ana.costa@example.org,Ana Costa,presets:film,,${d(-20)},`,
        `lee.park@example.org,Lee Park,editor,pro,${d(-45)},${d(20)}`,
        `sam.wright@example.org,Sam Wright,editor,pro,${d(-5)},${d(25)}`,
        `mia.novak@example.org,Mia Novak,editor,team,${d(-10)},${d(50)}`,
      ].join('\n');
  }
}

/** Columns each file needs, shown in the import dialog. */
export const IMPORT_HELP: Record<ImportKind, string> = {
  catalog: 'Columns: sku, name, kind (subscription or one_time), resource, and optionally tier, monthly_price, currency. One row per access a product gives. Plans for the same resource are ranked by monthly price.',
  payments: 'Columns: payer_email, sku, amount, paid_at, and optionally id, payer_name, currency, status (paid or refunded), refunded_at, period_end. A subscription without period_end counts for one month.',
  access: 'Columns: email, and optionally name, resource, tier, granted_at, expires_at. One row per access record; a row without resource adds a customer with no access.',
};
