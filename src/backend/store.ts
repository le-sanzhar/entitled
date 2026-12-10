// Minimal key-value interface so the business logic can run on Forge KVS in
// production and on an in-memory map in unit tests.

export interface Store {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
  delete(key: string): Promise<void>;
  /**
   * Store the value only if the key does not exist yet. Returns false when it already exists.
   * The key expires after ttlSeconds, so a crashed caller never holds it forever.
   */
  setIfAbsent<T>(key: string, value: T, ttlSeconds: number): Promise<boolean>;
}

/** Forge KVS limit for one value (240 KiB). */
export const KVS_MAX_VALUE_BYTES = 240 * 1024;

/** Chunk size for long lists: below the KVS limit, with room for JSON overhead. */
const CHUNK_BYTES = 200 * 1024;

const encoder = new TextEncoder();
const byteSize = (value: unknown) => encoder.encode(JSON.stringify(value)).length;

/** In-memory store for tests. maxValueBytes makes it reject values the way Forge storage does. */
export function memoryStore(options: { maxValueBytes?: number } = {}): Store {
  const data = new Map<string, { raw: string; expiresAt?: number }>();
  const live = (key: string) => {
    const entry = data.get(key);
    if (entry?.expiresAt !== undefined && entry.expiresAt <= Date.now()) {
      data.delete(key);
      return undefined;
    }
    return entry;
  };
  const write = (key: string, value: unknown, expiresAt?: number) => {
    const raw = JSON.stringify(value);
    if (options.maxValueBytes !== undefined && encoder.encode(raw).length > options.maxValueBytes) {
      throw new Error(`Value for ${key} is too large for storage`);
    }
    data.set(key, { raw, expiresAt });
  };
  return {
    async get<T>(key: string) {
      const entry = live(key);
      return entry === undefined ? undefined : (JSON.parse(entry.raw) as T);
    },
    async set<T>(key: string, value: T) {
      write(key, value);
    },
    async delete(key: string) {
      data.delete(key);
    },
    async setIfAbsent<T>(key: string, value: T, ttlSeconds: number) {
      if (live(key)) return false;
      write(key, value, Date.now() + ttlSeconds * 1000);
      return true;
    },
  };
}

/** Index record of a list saved in chunks: the chunks live at `${key}:0`, `${key}:1`, ... */
interface ListIndex {
  chunks: number;
  count: number;
}

const isIndex = (v: unknown): v is ListIndex =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && typeof (v as ListIndex).chunks === 'number';

/** Read a list saved with setList (or a plain array saved by earlier versions). */
export async function getList<T>(store: Store, key: string): Promise<T[]> {
  const head = await store.get<unknown>(key);
  if (Array.isArray(head)) return head as T[];
  if (!isIndex(head)) return [];
  const chunks = await Promise.all(
    Array.from({ length: head.chunks }, (_, i) => store.get<T[]>(`${key}:${i}`)),
  );
  return chunks.flatMap((c) => c ?? []);
}

/**
 * Save a list of any length: it is split into chunks below the storage limit.
 * Chunks are written first and the index last; chunks the new list no longer needs are removed.
 */
export async function setList<T>(store: Store, key: string, items: T[], chunkBytes = CHUNK_BYTES): Promise<void> {
  const chunks: T[][] = [];
  let current: T[] = [];
  let size = 2;
  for (const item of items) {
    const itemSize = byteSize(item) + 1;
    if (current.length && size + itemSize > chunkBytes) {
      chunks.push(current);
      current = [];
      size = 2;
    }
    current.push(item);
    size += itemSize;
  }
  if (current.length) chunks.push(current);

  const previous = await store.get<unknown>(key);
  await Promise.all(chunks.map((c, i) => store.set(`${key}:${i}`, c)));
  await store.set<ListIndex>(key, { chunks: chunks.length, count: items.length });
  if (isIndex(previous)) {
    for (let i = chunks.length; i < previous.chunks; i++) await store.delete(`${key}:${i}`);
  }
}

export async function deleteList(store: Store, key: string): Promise<void> {
  const head = await store.get<unknown>(key);
  await store.delete(key);
  if (isIndex(head)) {
    await Promise.all(Array.from({ length: head.chunks }, (_, i) => store.delete(`${key}:${i}`)));
  }
}

/** Storage keys (KVS allows letters, digits and ":._-#"). */
export const KEYS = {
  catalog: 'entitled:catalog',
  payments: 'entitled:payments',
  accounts: 'demo-lms:accounts',
  grants: 'demo-lms:grants',
  /** Fixes applied in the last minute, by mismatch id (repeat protection). */
  fixes: 'entitled:fixes',
  audit: 'entitled:audit',
  meta: 'entitled:meta',
  identityLinks: 'entitled:identity-links',
  settings: 'entitled:settings',
} as const;

/** Keys that hold chunked lists. */
export const LIST_KEYS: readonly string[] = [KEYS.payments, KEYS.accounts, KEYS.grants, KEYS.audit];

/** Short-lived lock so only one request works on a mismatch at a time. */
export const lockKey = (mismatchId: string) => `entitled:lock:${mismatchId}`;
