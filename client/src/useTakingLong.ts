import { useEffect, useState } from 'react';

/**
 * True once `active` has stayed true for `delayMs`. Used to explain a slow first load: the
 * free API host sleeps when idle and takes up to a minute to wake.
 */
export function useTakingLong(active: boolean, delayMs: number): boolean {
  const [elapsed, setElapsed] = useState(false);

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setElapsed(true), delayMs);
    return () => {
      clearTimeout(timer);
      setElapsed(false);
    };
  }, [active, delayMs]);

  return active && elapsed;
}
