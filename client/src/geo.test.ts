import { describe, expect, it } from 'vitest';
import { distanceKm, formatDistance } from './geo';

describe('distanceKm', () => {
  it('is zero for the same point', () => {
    expect(distanceKm({ lat: 51.5, lon: -0.1 }, { lat: 51.5, lon: -0.1 })).toBe(0);
  });

  it('matches a known distance (London to Brighton, about 76 km)', () => {
    const km = distanceKm({ lat: 51.5074, lon: -0.1278 }, { lat: 50.8284, lon: -0.1395 });
    expect(km).toBeCloseTo(75.5, 0);
  });

  it('works across the antimeridian', () => {
    expect(distanceKm({ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 })).toBeCloseTo(22.2, 0);
  });
});

describe('formatDistance', () => {
  it.each([
    [0.001, '10 m away'],
    [0.347, '350 m away'],
    [1.234, '1.2 km away'],
    [9.94, '9.9 km away'],
    [23.4, '23 km away'],
  ])('formats %s km as %s', (km, text) => {
    expect(formatDistance(km)).toBe(text);
  });
});
