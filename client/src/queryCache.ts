import { QueryClient, type Query } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import {
  removeOldestQuery,
  type AsyncStorage,
  type PersistedClient,
  type PersistQueryClientOptions,
} from '@tanstack/react-query-persist-client';

/**
 * Offline data. The query cache (spots, weather, and the signed-in account's saved spots) is
 * saved to localStorage and restored on load, so the app shows what you last saw when there's
 * no connection. The service worker only caches the app shell and map tiles; data lives here.
 */

const STORAGE_KEY = 'skate-spot-finder:queries';
const SEVEN_DAYS = 7 * 24 * 60 * 60 * 1000;
// Bump when a persisted response shape changes (as with the server's cache versions), so old
// data in browsers is discarded instead of crashing the app.
export const QUERY_CACHE_BUSTER = 'v1';
// localStorage holds about 5 MB. A spots response is ~10-100 KB and a weather cell ~25 KB, so
// these limits keep the cache well under that.
export const MAX_PERSISTED = { spots: 20, weather: 40 } as const;

export function createQueryClient(): QueryClient {
  return new QueryClient({
    // Restored queries must outlive the default 5 minutes, or they'd be dropped straight away.
    defaultOptions: { queries: { gcTime: SEVEN_DAYS } },
  });
}

/** Only data worth having offline. Never errors, place searches or anything half-loaded. */
export function shouldPersistQuery(query: Pick<Query, 'queryKey' | 'state'>): boolean {
  if (query.state.status !== 'success') return false;
  const [kind, mode] = query.queryKey;
  return (
    kind === 'spots' ||
    kind === 'weather' ||
    kind === 'account' ||
    // The signed-in account's saved spots, so they work offline. They're removed from the
    // cache (and so from storage) on sign-out or when the session ends. Device spots are
    // already in IndexedDB.
    (kind === 'saved' && mode === 'account')
  );
}

/**
 * Keeps only the newest spots and weather entries, so the cache fits in localStorage, and
 * drops anything fetched over 7 days ago. (maxAge alone isn't enough: it's checked against
 * the last save, and restored entries are saved again with every visit.)
 */
export function trimPersistedClient(client: PersistedClient, now: number): PersistedClient {
  const newestFirst = client.clientState.queries
    .filter((query) => now - query.state.dataUpdatedAt <= SEVEN_DAYS)
    .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt);
  const kept = { spots: 0, weather: 0 };
  const queries = newestFirst.filter((query) => {
    const kind = query.queryKey[0];
    if (kind !== 'spots' && kind !== 'weather') return true;
    kept[kind] += 1;
    return kept[kind] <= MAX_PERSISTED[kind];
  });
  return { ...client, clientState: { ...client.clientState, queries } };
}

export function persistOptions(
  storage: Storage | null,
): Omit<PersistQueryClientOptions, 'queryClient'> {
  return {
    persister: createAsyncStoragePersister({
      storage: clearOnFailedWrite(storage),
      key: STORAGE_KEY,
      throttleTime: 1000,
      serialize: (client) => JSON.stringify(trimPersistedClient(client, Date.now())),
      // Storage full: drop the oldest entries and try again.
      retry: removeOldestQuery,
    }),
    maxAge: SEVEN_DAYS,
    buster: QUERY_CACHE_BUSTER,
    dehydrateOptions: {
      shouldDehydrateQuery: shouldPersistQuery,
      // Never store mutations: a paused sign-in would put the password on disk.
      shouldDehydrateMutation: () => false,
    },
  };
}

/**
 * If a write fails (quota, private mode), remove the old copy too: an out-of-date snapshot
 * could still hold a signed-out account's notes. No stored cache is better than a stale one.
 */
export function clearOnFailedWrite(storage: Storage | null): AsyncStorage<string> | null {
  if (!storage) return null;
  return {
    getItem: (key) => storage.getItem(key),
    removeItem: (key) => storage.removeItem(key),
    setItem: (key, value) => {
      try {
        storage.setItem(key, value);
      } catch (error) {
        storage.removeItem(key);
        throw error;
      }
    },
  };
}

/**
 * After the stored cache is restored: the stored account may be out of date (signed in or out
 * in another tab), so ask the server again. Offline the request just waits, and the stored
 * account is used meanwhile.
 */
export function afterRestore(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ['account'] });
}

/** Deletes the stored copy of the query cache (it's written again on the next change). */
export function forgetStoredQueries(storage: Storage | null): void {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    // Storage blocked: there's nothing stored to remove.
  }
}

/** localStorage, or null where it's unavailable (some private modes, Android WebViews). */
export function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
