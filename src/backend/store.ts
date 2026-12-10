// Minimal key-value interface so the business logic can run on Forge KVS in
// production and on an in-memory map in unit tests.

export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
}

export function memoryStore(): Store {
  const data = new Map<string, string>();
  return {
    async get<T>(key: string) {
      const raw = data.get(key);
      return raw === undefined ? undefined : (JSON.parse(raw) as T);
    },
    async set<T>(key: string, value: T) {
      data.set(key, JSON.stringify(value));
    },
    async delete(key: string) {
      data.delete(key);
    },
  };
}

/** Storage keys (KVS allows letters, digits and ":._-#"). */
export const KEYS = {
  catalog: 'entitled:catalog',
  payments: 'entitled:payments',
  accounts: 'demo-lms:accounts',
  grants: 'demo-lms:grants',
  fixes: 'entitled:fixes',
  audit: 'entitled:audit',
  meta: 'entitled:meta',
  identityLinks: 'entitled:identity-links',
} as const;
