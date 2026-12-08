import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import type { NewSavedSpot } from '@skate/shared';
import { createLocalStore } from './localStore';

const stockwell: NewSavedSpot = {
  osmId: 'way/123',
  name: 'Stockwell Skatepark',
  kind: 'park',
  lat: 51.47,
  lon: -0.12,
  tags: { surface: 'concrete' },
  note: '',
};
const custom: NewSavedSpot = { ...stockwell, osmId: null, name: 'Car park ledge' };

describe('createLocalStore (IndexedDB)', () => {
  beforeEach(() => {
    // A fresh, empty in-memory IndexedDB for each test.
    vi.stubGlobal('indexedDB', new IDBFactory());
  });

  let clock = 0;
  const now = () => new Date(Date.UTC(2026, 5, 1) + clock++ * 1000);

  it('adds, lists, updates and removes spots', async () => {
    const store = createLocalStore(now);

    const first = await store.add(stockwell);
    await store.add(custom);
    expect(first).toEqual({ ...stockwell, id: expect.any(String), createdAt: expect.any(String) });
    expect((await store.list()).map((spot) => spot.name)).toEqual([
      'Stockwell Skatepark',
      'Car park ledge',
    ]);

    const updated = await store.update(first.id, { note: ' good ledge ' });
    expect(updated.note).toBe('good ledge');

    await store.remove(first.id);
    expect((await store.list()).map((spot) => spot.name)).toEqual(['Car park ledge']);
  });

  it('keeps spots when the database is opened again (a reload)', async () => {
    await createLocalStore(now).add(stockwell);

    expect(await createLocalStore(now).list()).toHaveLength(1);
  });

  it('returns the existing entry when an OSM spot is saved twice', async () => {
    const store = createLocalStore(now);

    const first = await store.add(stockwell);
    const again = await store.add({ ...stockwell, note: 'ignored' });

    expect(again).toEqual(first);
    expect(await store.list()).toHaveLength(1);
  });

  it('saves an OSM spot once even when saved twice at the same moment', async () => {
    const store = createLocalStore(now);

    const [a, b] = await Promise.all([store.add(stockwell), store.add(stockwell)]);
    await Promise.all([store.add(custom), store.add(custom)]);

    expect(a.id).toBe(b.id);
    expect((await store.list()).map((spot) => spot.name)).toEqual([
      'Stockwell Skatepark',
      'Car park ledge',
      'Car park ledge',
    ]);
  });

  it('rejects what the server would reject', async () => {
    const store = createLocalStore(now);

    await expect(store.add({ ...stockwell, name: ' ' })).rejects.toThrow('Give the spot a name.');
    await expect(store.update('missing', { note: 'x' })).rejects.toThrow('not found');
  });
});
