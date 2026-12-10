import { describe, it, expect } from 'vitest';
import { memoryStore, getList, setList, deleteList, KVS_MAX_VALUE_BYTES } from '../src/backend/store';

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

describe('chunked lists', () => {
  it('splits a large list into values under the storage limit and reads it back in order', async () => {
    const store = memoryStore({ maxValueBytes: KVS_MAX_VALUE_BYTES });
    const items = Array.from({ length: 5000 }, (_, i) => ({ id: `pay_${i}`, payerEmail: `customer.${i}@example.com`, note: 'x'.repeat(60) }));
    expect(bytes(items)).toBeGreaterThan(KVS_MAX_VALUE_BYTES);
    await setList(store, 'entitled:payments', items);
    expect(await getList(store, 'entitled:payments')).toEqual(items);
  });

  it('removes chunks that are no longer used when the list shrinks', async () => {
    const store = memoryStore();
    await setList(store, 'k', [1, 2, 3, 4, 5, 6], 8);
    await setList(store, 'k', [7], 8);
    expect(await getList(store, 'k')).toEqual([7]);
    expect(await store.get('k:1')).toBeUndefined();
    await deleteList(store, 'k');
    expect(await getList(store, 'k')).toEqual([]);
    expect(await store.get('k:0')).toBeUndefined();
  });

  it('still reads lists saved as one plain array by earlier versions', async () => {
    const store = memoryStore();
    await store.set('old', [{ id: 'a' }]);
    expect(await getList(store, 'old')).toEqual([{ id: 'a' }]);
  });

  it('memory store rejects values over the limit, like Forge storage', async () => {
    const store = memoryStore({ maxValueBytes: 10 });
    await expect(store.set('k', 'x'.repeat(20))).rejects.toThrow(/too large/);
  });
});

describe('setIfAbsent', () => {
  it('lets only the first caller take a key until it is deleted', async () => {
    const store = memoryStore();
    const results = await Promise.all([store.setIfAbsent('lock', 1, 60), store.setIfAbsent('lock', 2, 60)]);
    expect(results.sort()).toEqual([false, true]);
    await store.delete('lock');
    expect(await store.setIfAbsent('lock', 3, 60)).toBe(true);
  });
});
