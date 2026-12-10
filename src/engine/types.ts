// Domain types for the Entitled reconciliation engine.
// The engine is pure TypeScript: no Forge, no I/O, no AI. Same input -> same output.

/** ISO-8601 timestamp, e.g. "2026-12-01T00:00:00Z". */
export type IsoDate = string;

/** Access level inside a product. Higher rank = more access (see CatalogItem.tiers). */
export type Tier = string;

/** "Paid": one record per purchase or subscription, Stripe-like. */
export interface Payment {
  id: string;
  /** Email used at checkout. Matched against the service account email. */
  payerEmail: string;
  payerName?: string;
  /** Catalog SKU that was bought, e.g. "plan-premium-monthly" or "course-typescript". */
  sku: string;
  /** Amount in minor units (cents). */
  amount: number;
  currency: string;
  paidAt: IsoDate;
  status: 'paid' | 'refunded';
  refundedAt?: IsoDate;
  /** Subscriptions only: end of the period that was paid for. */
  periodEnd?: IsoDate;
}

/** One right that a SKU gives, e.g. { resource: "platform", tier: "premium" }. */
export interface CatalogGrant {
  resource: string;
  tier?: Tier;
}

/** "Should have": what each SKU entitles the customer to. */
export interface CatalogItem {
  sku: string;
  name: string;
  kind: 'subscription' | 'one_time';
  /** What the SKU unlocks. A course SKU usually grants one course resource. */
  grants: CatalogGrant[];
  /** Monthly list price in minor units, used to estimate revenue at risk. */
  monthlyPrice?: number;
  currency?: string;
}

/** Tier order per resource, lowest first, e.g. { platform: ["basic", "premium"] }. */
export type TierOrder = Record<string, Tier[]>;

export interface Catalog {
  items: CatalogItem[];
  tierOrder: TierOrder;
}

/** A service account (LMS or SaaS user). */
export interface Account {
  id: string;
  email: string;
  name?: string;
}

/** "Granted": an access right that actually exists in the customer's service. */
export interface Grant {
  id: string;
  accountId: string;
  resource: string;
  tier?: Tier;
  grantedAt: IsoDate;
  /** Missing = lifetime access. */
  expiresAt?: IsoDate;
}

export interface EngineInput {
  payments: Payment[];
  catalog: Catalog;
  accounts: Account[];
  grants: Grant[];
  /** Reconciliation time. Passed in so results are reproducible. */
  now: IsoDate;
  /** Days after a subscription period ends before access counts as unpaid. Default 0. */
  graceDays?: number;
  /**
   * Payer emails a person has confirmed as belonging to an account (scenario 5 after review).
   * Keys are lower-case payer emails, values are account ids.
   */
  identityLinks?: Record<string, string>;
}

export type Direction = 'under' | 'over';

export type Reason =
  | 'NOT_GRANTED' // 1. paid, access never granted
  | 'WRONG_TIER_LOWER' // 2. paid Premium, got Basic
  | 'WRONG_TIER_HIGHER' // 2b. paid Basic, got Premium (over)
  | 'SUBSCRIPTION_EXPIRED' // 3. subscription ended, access remains
  | 'REFUNDED' // 4. refunded, access remains
  | 'IDENTITY_MISMATCH' // 5. paid from an email that has no account
  | 'ENROLLMENT_MISSING' // 6. course bought, enrollment missing
  | 'EXPIRY_NOT_EXTENDED' // 7. renewed, access end date not moved
  | 'NO_PAYMENT'; // access with no payment at all

export type ActionType = 'GRANT' | 'REVOKE' | 'CHANGE_TIER' | 'EXTEND' | 'MANUAL_REVIEW' | 'LINK_IDENTITY';

export interface RecommendedAction {
  type: ActionType;
  accountId?: string;
  resource?: string;
  tier?: Tier;
  expiresAt?: IsoDate;
  /** Grant to change or remove (REVOKE / CHANGE_TIER / EXTEND). */
  grantId?: string;
  /** False when a human must investigate first (identity mismatch). */
  autoFixable: boolean;
}

export interface Evidence {
  paymentIds: string[];
  grantIds: string[];
  skus: string[];
}

export interface Mismatch {
  /** Stable id: same situation -> same id. Used as idempotency key for fixes. */
  id: string;
  direction: Direction;
  reason: Reason;
  /** Customer email the mismatch belongs to (account email or payer email). */
  email: string;
  accountId?: string;
  resource?: string;
  /** Plain-English explanation for support agents. */
  summary: string;
  evidence: Evidence;
  action: RecommendedAction;
  /** Over-entitlement on a subscription: monthly revenue not collected (minor units). */
  monthlyRevenueAtRisk?: number;
  /** Over-entitlement on a one-time product: price not collected (minor units). */
  oneTimeRevenueAtRisk?: number;
  /** Identity mismatch: accounts that might belong to the payer (same name). */
  candidateAccountIds?: string[];
  /** Under-entitlement: amount the customer paid for access they don't have. */
  paidAmountAffected?: number;
  currency?: string;
}

export interface EngineResult {
  mismatches: Mismatch[];
  totals: {
    under: number;
    over: number;
    /** Sum of monthlyRevenueAtRisk per currency. */
    monthlyRevenueAtRisk: Record<string, number>;
    /** Sum of oneTimeRevenueAtRisk per currency. */
    oneTimeRevenueAtRisk: Record<string, number>;
  };
}
