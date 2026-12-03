import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createCache, FAILURE_COOLDOWN_MS, type Cached } from './cache.js';
import { openDb } from './db.js';

const TTL_SECONDS = 60;

describe('createCache', () => {
  let nowMs: number;
  let cached: Cached;

  beforeEach(() => {
    nowMs = Date.parse('2026-06-01T12:00:00Z');
    cached = createCache(openDb(':memory:'), () => new Date(nowMs));
  });

  it('fetches on a miss and serves the stored value while fresh', async () => {
    const fetcher = vi.fn().mockResolvedValue({ value: 1 });

    const first = await cached('k', TTL_SECONDS, fetcher);
    nowMs += 59_000;
    const second = await cached('k', TTL_SECONDS, fetcher);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(first).toEqual({
      data: { value: 1 },
      fetchedAt: new Date('2026-06-01T12:00:00Z'),
      stale: false,
    });
    expect(second).toEqual(first);
  });

  it('refetches once the entry has expired', async () => {
    const fetcher = vi.fn().mockResolvedValueOnce('old').mockResolvedValueOnce('new');

    await cached('k', TTL_SECONDS, fetcher);
    nowMs += 60_000;
    const result = await cached('k', TTL_SECONDS, fetcher);

    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(result).toMatchObject({ data: 'new', stale: false });
  });

  it('serves the expired entry as stale when the refetch fails', async () => {
    await cached('k', TTL_SECONDS, () => Promise.resolve('old'));
    nowMs += 120_000;

    const result = await cached('k', TTL_SECONDS, () => Promise.reject(new Error('down')));

    expect(result).toEqual({
      data: 'old',
      fetchedAt: new Date('2026-06-01T12:00:00Z'),
      stale: true,
    });
  });

  it('throws when the fetch fails and nothing is cached', async () => {
    await expect(cached('k', TTL_SECONDS, () => Promise.reject(new Error('down')))).rejects.toThrow(
      'down',
    );
  });

  it('shares one upstream call between concurrent requests for the same key', async () => {
    const fetcher = vi.fn().mockResolvedValue('value');

    const results = await Promise.all([
      cached('k', TTL_SECONDS, fetcher),
      cached('k', TTL_SECONDS, fetcher),
      cached('k', TTL_SECONDS, fetcher),
    ]);

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(results.map((r) => r.data)).toEqual(['value', 'value', 'value']);
  });

  it('after a failure, serves stale data immediately instead of retrying during the cooldown', async () => {
    await cached('k', TTL_SECONDS, () => Promise.resolve('old'));
    nowMs += 120_000;
    await cached('k', TTL_SECONDS, () => Promise.reject(new Error('down')));
    const fetcher = vi.fn().mockResolvedValue('new');

    nowMs += FAILURE_COOLDOWN_MS - 1;
    const during = await cached('k', TTL_SECONDS, fetcher);
    nowMs += 1;
    const after = await cached('k', TTL_SECONDS, fetcher);

    expect(during).toMatchObject({ data: 'old', stale: true });
    expect(after).toMatchObject({ data: 'new', stale: false });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('rethrows the last error during the cooldown when nothing is cached', async () => {
    await expect(
      cached('k', TTL_SECONDS, () => Promise.reject(new Error('down'))),
    ).rejects.toThrow();
    const fetcher = vi.fn().mockResolvedValue('value');

    await expect(cached('k', TTL_SECONDS, fetcher)).rejects.toThrow('down');
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps different keys separate', async () => {
    await cached('a', TTL_SECONDS, () => Promise.resolve('A'));
    const result = await cached('b', TTL_SECONDS, () => Promise.resolve('B'));

    expect(result.data).toBe('B');
  });
});
