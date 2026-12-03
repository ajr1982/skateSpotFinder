import { describe, expect, it } from 'vitest';
import { weatherCell } from './weather.js';

describe('weatherCell', () => {
  it('rounds to the nearest 0.1°', () => {
    expect(weatherCell(51.5074, -0.1278)).toEqual({ lat: 51.5, lon: -0.1 });
    expect(weatherCell(51.46, -0.16)).toEqual({ lat: 51.5, lon: -0.2 });
  });

  it('puts nearby spots in the same cell', () => {
    expect(weatherCell(51.52, -0.11)).toEqual(weatherCell(51.48, -0.14));
  });

  it('avoids -0, so keys and URLs are stable', () => {
    expect(Object.is(weatherCell(-0.01, -0.02).lat, 0)).toBe(true);
    expect(Object.is(weatherCell(-0.01, -0.02).lon, 0)).toBe(true);
  });

  it('has no float noise', () => {
    expect(weatherCell(0.3, 0.7)).toEqual({ lat: 0.3, lon: 0.7 });
  });
});
