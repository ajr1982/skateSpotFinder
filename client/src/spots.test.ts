import { describe, expect, it } from 'vitest';
import type { Spot, SpotsResponse } from '@skate/shared';
import { spotsInView, spotsStatus } from './spots';

const spot = (id: string, name: string, lat: number, lon: number): Spot => ({
  id,
  name,
  kind: 'park',
  lat,
  lon,
  tags: {},
});

describe('spotsInView', () => {
  it('keeps only spots inside the bounds, sorted by name', () => {
    const spots = [
      spot('1', 'Zed', 51.5, -0.1),
      spot('2', 'Outside', 52, -0.1),
      spot('3', 'Alpha', 51.45, -0.15),
    ];

    expect(spotsInView(spots, [-0.2, 51.4, 0, 51.6]).map((s) => s.name)).toEqual(['Alpha', 'Zed']);
  });
});

describe('spotsStatus', () => {
  const fresh: SpotsResponse = { spots: [], fetchedAt: '2026-06-01T12:00:00.000Z', stale: false };
  const base = { tooLarge: false, isError: false, visibleCount: 0 };

  it('asks the user to zoom in when the view is too large', () => {
    expect(spotsStatus({ ...base, tooLarge: true, data: fresh })).toBe('Zoom in to see spots.');
  });

  it('shows the error message', () => {
    expect(spotsStatus({ ...base, isError: true, errorMessage: 'Spot data is unavailable' })).toBe(
      'Spot data is unavailable',
    );
  });

  it('shows loading before any data arrives', () => {
    expect(spotsStatus(base)).toBe('Loading spots…');
  });

  it('counts spots in view, with correct plurals', () => {
    expect(spotsStatus({ ...base, data: fresh, visibleCount: 1 })).toBe('1 spot in view.');
    expect(spotsStatus({ ...base, data: fresh, visibleCount: 3 })).toBe('3 spots in view.');
    expect(spotsStatus({ ...base, data: fresh })).toMatch(/^No spots in view/);
  });

  it('says how many spots are good to skate once scores are in', () => {
    const scored = { ...base, data: fresh, visibleCount: 12, scoredCount: 12 };

    expect(spotsStatus({ ...scored, goCount: 5 })).toBe('12 spots in view, 5 good to skate now.');
    expect(spotsStatus({ ...scored, goCount: 0 })).toBe(
      '12 spots in view, none good to skate right now.',
    );
  });

  it('holds the good-to-skate count until all weather has arrived', () => {
    expect(
      spotsStatus({
        ...base,
        data: fresh,
        visibleCount: 3,
        scoredCount: 1,
        goCount: 0,
        weatherPending: true,
      }),
    ).toBe('3 spots in view, checking weather…');
  });

  it('says when weather could not be loaded', () => {
    expect(
      spotsStatus({ ...base, data: fresh, visibleCount: 3, scoredCount: 0, weatherFailed: true }),
    ).toBe('3 spots in view. Weather is unavailable right now for some spots.');
  });

  it('warns when the weather may be out of date', () => {
    expect(
      spotsStatus({
        ...base,
        data: fresh,
        visibleCount: 2,
        scoredCount: 2,
        goCount: 1,
        weatherStale: true,
      }),
    ).toBe('2 spots in view, 1 good to skate now. Weather may be out of date.');
  });

  it('says when it is showing saved data because live data is unavailable', () => {
    expect(spotsStatus({ ...base, data: { ...fresh, stale: true }, visibleCount: 2 })).toMatch(
      /^2 spots in view\. Live data is unavailable, showing data saved /,
    );
  });
});
