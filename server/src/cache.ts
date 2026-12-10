import type { Db } from './db.js';

export interface CacheResult<T> {
  data: T;
  fetchedAt: Date;
  /** True when upstream failed and an expired entry was served instead. */
  stale: boolean;
}

interface CacheRow {
  payload_json: string;
  fetched_at: number;
  ttl_seconds: number;
}

export type Cached = <T>(
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>,
) => Promise<CacheResult<T>>;

/**
 * Read-through cache backed by the SQLite `cache` table.
 *
 * - Fresh entry: returned without calling upstream.
 * - Missing or expired: fetched and stored.
 * - Fetch fails but an expired entry exists: the expired entry is served with `stale: true`,
 *   because slightly old spots beat an error screen.
 *
 * Concurrent calls for the same key share one upstream request, so a burst of map moves
 * can't stampede Overpass.
 *
 * After a failure, the key isn't retried for `FAILURE_COOLDOWN_MS`: requests get the stale entry
 * (or the error) immediately, instead of each waiting out the upstream timeout again.
 */
export const FAILURE_COOLDOWN_MS = 60_000;

export type FindCached = <T>(
  keyPrefix: string,
  matches: (key: string) => boolean,
) => (CacheResult<T> & { key: string }) | null;

/**
 * Finds the newest entry whose key starts with `keyPrefix` and passes `matches`, fresh or not
 * (`stale` says which). The spots route uses it to answer a view from a larger cached area.
 */
export function createCacheLookup(db: Db, now: () => Date): FindCached {
  // A range on the primary key (prefix up to the prefix with its last character bumped) uses the
  // index, and only small columns are read for the scan; one payload is loaded at the end.
  const selectMeta = db.prepare<[string, string], Omit<CacheRow, 'payload_json'> & { key: string }>(
    `SELECT key, fetched_at, ttl_seconds FROM cache
     WHERE key >= ? AND key < ? ORDER BY fetched_at DESC`,
  );
  const selectPayload = db.prepare<[string], Pick<CacheRow, 'payload_json'>>(
    'SELECT payload_json FROM cache WHERE key = ?',
  );
  return <T>(keyPrefix: string, matches: (key: string) => boolean) => {
    const nowMs = now().getTime();
    const end =
      keyPrefix.slice(0, -1) + String.fromCharCode(keyPrefix.charCodeAt(keyPrefix.length - 1) + 1);
    const isFresh = (row: { fetched_at: number; ttl_seconds: number }) =>
      nowMs - row.fetched_at < row.ttl_seconds * 1000;
    const rows = selectMeta.all(keyPrefix, end).filter((row) => matches(row.key));
    // Prefer any fresh entry; otherwise the newest expired one.
    const row = rows.find(isFresh) ?? rows[0];
    const payload = row && selectPayload.get(row.key);
    if (!row || !payload) return null;
    return {
      key: row.key,
      data: JSON.parse(payload.payload_json) as T,
      fetchedAt: new Date(row.fetched_at),
      stale: !isFresh(row),
    };
  };
}

export function createCache(db: Db, now: () => Date): Cached {
  const select = db.prepare<[string], CacheRow>(
    'SELECT payload_json, fetched_at, ttl_seconds FROM cache WHERE key = ?',
  );
  const upsert = db.prepare<[string, string, number, number]>(
    `INSERT INTO cache (key, payload_json, fetched_at, ttl_seconds) VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       payload_json = excluded.payload_json,
       fetched_at = excluded.fetched_at,
       ttl_seconds = excluded.ttl_seconds`,
  );
  const inFlight = new Map<string, Promise<CacheResult<unknown>>>();
  const recentFailures = new Map<string, { at: number; error: unknown }>();

  function staleResult<T>(row: CacheRow): CacheResult<T> {
    return {
      data: JSON.parse(row.payload_json) as T,
      fetchedAt: new Date(row.fetched_at),
      stale: true,
    };
  }

  async function load<T>(
    key: string,
    ttlSeconds: number,
    fetcher: () => Promise<T>,
  ): Promise<CacheResult<T>> {
    const row = select.get(key);
    const nowMs = now().getTime();

    if (row && nowMs - row.fetched_at < row.ttl_seconds * 1000) {
      return {
        data: JSON.parse(row.payload_json) as T,
        fetchedAt: new Date(row.fetched_at),
        stale: false,
      };
    }

    const failure = recentFailures.get(key);
    if (failure && nowMs - failure.at < FAILURE_COOLDOWN_MS) {
      if (row) return staleResult<T>(row);
      throw failure.error;
    }

    try {
      const data = await fetcher();
      upsert.run(key, JSON.stringify(data), nowMs, ttlSeconds);
      recentFailures.delete(key);
      return { data, fetchedAt: new Date(nowMs), stale: false };
    } catch (error) {
      recentFailures.set(key, { at: nowMs, error });
      if (!row) throw error;
      return staleResult<T>(row);
    }
  }

  return <T>(key: string, ttlSeconds: number, fetcher: () => Promise<T>) => {
    const pending = inFlight.get(key);
    if (pending) return pending as Promise<CacheResult<T>>;

    const promise = load(key, ttlSeconds, fetcher).finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  };
}
