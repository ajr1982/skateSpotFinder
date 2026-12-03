/**
 * Runs at most `max` tasks at once; the rest wait in order.
 * Overpass allows roughly two concurrent queries per IP, so panning across several
 * uncached areas queues up instead of triggering 429s.
 */
export function createLimiter(max: number) {
  let active = 0;
  const waiting: Array<() => void> = [];

  return async function run<T>(task: () => Promise<T>): Promise<T> {
    if (active >= max) await new Promise<void>((resolve) => waiting.push(resolve));
    active++;
    try {
      return await task();
    } finally {
      active--;
      waiting.shift()?.();
    }
  };
}
