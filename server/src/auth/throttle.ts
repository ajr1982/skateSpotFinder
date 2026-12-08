/** Most keys to remember. Past this, expired entries are swept and then the oldest dropped. */
const MAX_KEYS = 10_000;

/**
 * Counts attempts per key (a username or an IP address) in a fixed window. In memory: it
 * resets when the server restarts, which is fine for one small server and needs no dependency.
 *
 * Callers record an attempt *before* the slow password check, so a burst of parallel requests
 * can't all slip in while the count is still zero.
 */
export function createAttemptThrottle(now: () => Date, maxAttempts: number, windowMs: number) {
  const attempts = new Map<string, { count: number; windowStart: number }>();

  function isExpired(entry: { windowStart: number }): boolean {
    return now().getTime() - entry.windowStart >= windowMs;
  }

  function current(key: string) {
    const entry = attempts.get(key);
    if (entry && isExpired(entry)) {
      attempts.delete(key);
      return undefined;
    }
    return entry;
  }

  /** Keeps memory bounded when many different keys are tried (e.g. a spray of usernames). */
  function prune(): void {
    if (attempts.size < MAX_KEYS) return;
    for (const [key, entry] of attempts) if (isExpired(entry)) attempts.delete(key);
    // Maps iterate in insertion order, so the first keys are the oldest windows. Trim to 90%,
    // so this full scan runs once per thousand new keys rather than on every one.
    for (const key of attempts.keys()) {
      if (attempts.size < MAX_KEYS * 0.9) break;
      attempts.delete(key);
    }
  }

  return {
    isBlocked(key: string): boolean {
      return (current(key)?.count ?? 0) >= maxAttempts;
    },
    record(key: string): void {
      const entry = current(key);
      if (entry) {
        entry.count += 1;
        return;
      }
      prune();
      attempts.set(key, { count: 1, windowStart: now().getTime() });
    },
    reset(key: string): void {
      attempts.delete(key);
    },
    /** For tests: how many keys are remembered. */
    get size(): number {
      return attempts.size;
    },
  };
}
