import { useEffect, useState } from 'react';

/**
 * The current time (unix ms), refreshed every `intervalMs`. Scoring is pure and takes `now`
 * as an argument; this hook is where the real clock comes in, so scores move on as hours pass.
 */
export function useNow(intervalMs: number): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(timer);
  }, [intervalMs]);

  return now;
}
