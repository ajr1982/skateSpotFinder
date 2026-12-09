import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useTakingLong } from './useTakingLong';

describe('useTakingLong', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('turns true only after staying active for the delay, and resets when done', () => {
    const { result, rerender } = renderHook(({ active }) => useTakingLong(active, 8000), {
      initialProps: { active: true },
    });
    act(() => vi.advanceTimersByTime(7999));
    expect(result.current).toBe(false);
    act(() => vi.advanceTimersByTime(1));
    expect(result.current).toBe(true);

    rerender({ active: false });
    expect(result.current).toBe(false);

    // A new load starts counting from zero again.
    rerender({ active: true });
    act(() => vi.advanceTimersByTime(4000));
    expect(result.current).toBe(false);
  });
});
