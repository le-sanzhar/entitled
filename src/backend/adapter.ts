// "Granted" side: adapter to the customer's service (LMS / SaaS).
// The demo adapter keeps accounts and grants in Forge storage, no external hosting.
// A real adapter would call the service's API with the same interface.
// Every write is idempotent: repeating it leaves the same state, never a duplicate grant.

import type { Account, Grant, Tier } from '../engine/types';
import { getList, KEYS, setList, type Store } from './store';

export interface GrantRequest {
  accountId: string;
  resource: string;
  tier?: Tier;
  expiresAt?: string;
}

export interface ServiceAdapter {
  listAccounts(): Promise<Account[]>;
  getGrants(accountId?: string): Promise<Grant[]>;
  /** Upsert by (accountId, resource): a second call updates, never duplicates. */
  grant(req: GrantRequest, now: string): Promise<Grant>;
  /** Removing an already-removed grant is a no-op. */
  revoke(grantId: string): Promise<{ removed: boolean }>;
  changeTier(grantId: string, tier: Tier | undefined, expiresAt: string | undefined): Promise<Grant | undefined>;
  extend(grantId: string, expiresAt: string | undefined): Promise<Grant | undefined>;
}

export class DemoServiceAdapter implements ServiceAdapter {
  constructor(private readonly store: Store) {}

  async listAccounts(): Promise<Account[]> {
    return getList<Account>(this.store, KEYS.accounts);
  }

  async getGrants(accountId?: string): Promise<Grant[]> {
    const all = await getList<Grant>(this.store, KEYS.grants);
    return accountId ? all.filter((g) => g.accountId === accountId) : all;
  }

  async grant(req: GrantRequest, now: string): Promise<Grant> {
    const all = await this.getGrants();
    const existing = all.find((g) => g.accountId === req.accountId && g.resource === req.resource);
    if (existing) {
      existing.tier = req.tier;
      existing.expiresAt = req.expiresAt;
      await setList(this.store, KEYS.grants, all);
      return existing;
    }
    const created: Grant = {
      id: `grant_${req.accountId}_${req.resource}`.replace(/[^a-zA-Z0-9_.:-]/g, '-'),
      accountId: req.accountId,
      resource: req.resource,
      tier: req.tier,
      grantedAt: now,
      expiresAt: req.expiresAt,
    };
    all.push(created);
    await setList(this.store, KEYS.grants, all);
    return created;
  }

  async revoke(grantId: string) {
    const all = await this.getGrants();
    const rest = all.filter((g) => g.id !== grantId);
    if (rest.length === all.length) return { removed: false };
    await setList(this.store, KEYS.grants, rest);
    return { removed: true };
  }

  async changeTier(grantId: string, tier: Tier | undefined, expiresAt: string | undefined) {
    return this.update(grantId, (g) => {
      g.tier = tier;
      if (expiresAt !== undefined) g.expiresAt = expiresAt;
    });
  }

  async extend(grantId: string, expiresAt: string | undefined) {
    return this.update(grantId, (g) => {
      g.expiresAt = expiresAt;
    });
  }

  private async update(grantId: string, change: (g: Grant) => void) {
    const all = await this.getGrants();
    const g = all.find((x) => x.id === grantId);
    if (!g) return undefined;
    change(g);
    await setList(this.store, KEYS.grants, all);
    return g;
  }
}
