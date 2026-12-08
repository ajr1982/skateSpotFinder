import { afterEach, describe, expect, it } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { formatUpdatedAt, useOnline } from './online';

describe('useOnline', () => {
  afterEach(() => onlineManager.setOnline(true));

  it('follows the online manager', () => {
    const { result } = renderHook(() => useOnline());
    expect(result.current).toBe(true);

    act(() => onlineManager.setOnline(false));
    expect(result.current).toBe(false);
  });
});

describe('formatUpdatedAt', () => {
  // Local times, so the checks don't depend on the machine's time zone; the clock format
  // (12 or 24 hour) follows the locale, so only the words around it are checked.
  const now = new Date(2026, 5, 10, 18, 0);

  it('says today or yesterday for recent data', () => {
    expect(formatUpdatedAt(new Date(2026, 5, 10, 9, 5).toISOString(), now)).toMatch(/^today at /);
    expect(formatUpdatedAt(new Date(2026, 5, 9, 23, 0).toISOString(), now)).toMatch(
      /^yesterday at /,
    );
  });

  it('includes the date for older data, so a week-old time is not mistaken for this week', () => {
    const label = formatUpdatedAt(new Date(2026, 5, 3, 14, 5).toISOString(), now);
    expect(label).toMatch(/3/);
    expect(label).not.toMatch(/today|yesterday/);
  });

  it('copes with a bad date', () => {
    expect(formatUpdatedAt('nonsense')).toBe('an unknown time');
  });
});
