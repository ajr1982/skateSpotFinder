import { describe, expect, it } from 'vitest';
import { createAttemptThrottle } from './throttle.js';

describe('createAttemptThrottle', () => {
  it('blocks a key after the limit until its window ends', () => {
    let now = 0;
    const throttle = createAttemptThrottle(() => new Date(now), 2, 1000);

    throttle.record('a');
    throttle.record('a');
    expect(throttle.isBlocked('a')).toBe(true);
    expect(throttle.isBlocked('b')).toBe(false);

    now = 1000;
    expect(throttle.isBlocked('a')).toBe(false);
  });

  it('keeps memory bounded when many different keys are tried', () => {
    const throttle = createAttemptThrottle(() => new Date(0), 10, 1000);

    for (let i = 0; i < 25_000; i++) throttle.record(`user${i}`);

    expect(throttle.size).toBeLessThanOrEqual(10_000);
  });
});
