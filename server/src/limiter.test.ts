import { describe, expect, it } from 'vitest';
import { createLimiter } from './limiter.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('createLimiter', () => {
  it('runs at most `max` tasks at once and starts queued tasks in order', async () => {
    const run = createLimiter(2);
    const gates = [deferred(), deferred(), deferred()];
    const started: number[] = [];

    const results = gates.map((gate, i) =>
      run(async () => {
        started.push(i);
        await gate.promise;
        return i;
      }),
    );
    await Promise.resolve();
    expect(started).toEqual([0, 1]);

    gates[0]?.resolve();
    await results[0];
    await Promise.resolve();
    expect(started).toEqual([0, 1, 2]);

    gates[1]?.resolve();
    gates[2]?.resolve();
    expect(await Promise.all(results)).toEqual([0, 1, 2]);
  });

  it('frees the slot when a task fails', async () => {
    const run = createLimiter(1);

    await expect(run(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');

    expect(await run(() => Promise.resolve('next'))).toBe('next');
  });
});
