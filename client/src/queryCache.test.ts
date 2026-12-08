import { describe, expect, it, vi } from 'vitest';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { QueryClient } from '@tanstack/react-query';
import {
  afterRestore,
  clearOnFailedWrite,
  forgetStoredQueries,
  MAX_PERSISTED,
  persistOptions,
  shouldPersistQuery,
  trimPersistedClient,
} from './queryCache';

const query = (queryKey: unknown[], status: 'success' | 'error' | 'pending' = 'success') =>
  // Only the fields shouldPersistQuery reads; a full Query needs a whole cache to build.
  ({ queryKey, state: { status } }) as unknown as Parameters<typeof shouldPersistQuery>[0];

describe('shouldPersistQuery', () => {
  it.each([
    [['spots', [0, 0, 1, 1]]],
    [['weather', 51.5, -0.1]],
    [['account']],
    [['saved', 'account', 'alex']],
  ])('keeps %j for offline use', (key) => {
    expect(shouldPersistQuery(query(key))).toBe(true);
  });

  it.each([
    [['geocode', 'London']],
    // Device spots are already in IndexedDB.
    [['saved', 'device', '']],
  ])('does not keep %j', (key) => {
    expect(shouldPersistQuery(query(key))).toBe(false);
  });

  it('never keeps failed or unfinished queries', () => {
    expect(shouldPersistQuery(query(['spots'], 'error'))).toBe(false);
    expect(shouldPersistQuery(query(['weather'], 'pending'))).toBe(false);
  });
});

describe('trimPersistedClient', () => {
  const dehydrated = (kind: string, updatedAt: number) => ({
    queryKey: [kind, updatedAt],
    queryHash: `${kind}${updatedAt}`,
    state: { dataUpdatedAt: updatedAt, status: 'success' },
  });

  it('keeps only the newest spots and weather entries, and everything else', () => {
    const queries = [
      ...Array.from({ length: 30 }, (_, i) => dehydrated('spots', i)),
      ...Array.from({ length: 50 }, (_, i) => dehydrated('weather', i)),
      dehydrated('account', 0),
    ];
    const client = {
      timestamp: 0,
      buster: 'v1',
      clientState: { mutations: [], queries },
    } as unknown as PersistedClient;

    const kept = trimPersistedClient(client, 100).clientState.queries;
    const of = (kind: string) => kept.filter((q) => q.queryKey[0] === kind);

    expect(of('spots')).toHaveLength(MAX_PERSISTED.spots);
    expect(of('weather')).toHaveLength(MAX_PERSISTED.weather);
    expect(of('account')).toHaveLength(1);
    // The oldest are the ones dropped.
    expect(Math.min(...of('spots').map((q) => q.state.dataUpdatedAt))).toBe(10);
  });

  it('drops entries fetched over 7 days ago, whatever their kind', () => {
    const day = 24 * 60 * 60 * 1000;
    const now = 30 * day;
    const client = {
      timestamp: now,
      buster: 'v1',
      clientState: {
        mutations: [],
        queries: [dehydrated('spots', now - 8 * day), dehydrated('account', now - 6 * day)],
      },
    } as unknown as PersistedClient;

    const kept = trimPersistedClient(client, now).clientState.queries;

    expect(kept.map((q) => q.queryKey[0])).toEqual(['account']);
  });
});

describe('stored cache safety', () => {
  it('never stores mutations (a paused sign-in would hold a password)', () => {
    const { dehydrateOptions } = persistOptions(null);
    expect(dehydrateOptions?.shouldDehydrateMutation?.({} as never)).toBe(false);
  });

  it('removes the old copy when a write fails, rather than keep a stale one', () => {
    const storage = {
      getItem: vi.fn(),
      removeItem: vi.fn(),
      setItem: vi.fn(() => {
        throw new DOMException('full', 'QuotaExceededError');
      }),
    } as unknown as Storage;

    expect(() => clearOnFailedWrite(storage)?.setItem('k', 'v')).toThrow('full');
    expect(storage.removeItem).toHaveBeenCalledWith('k');
  });

  it('can forget the stored cache, e.g. on sign-out', () => {
    localStorage.setItem('skate-spot-finder:queries', '{}');
    forgetStoredQueries(localStorage);
    expect(localStorage.getItem('skate-spot-finder:queries')).toBeNull();
  });

  it('asks the server about the account again after a restore', async () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(['account'], null);

    await afterRestore(queryClient);

    expect(queryClient.getQueryState(['account'])?.isInvalidated).toBe(true);
  });
});
