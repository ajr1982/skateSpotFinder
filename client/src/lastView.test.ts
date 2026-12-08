import { describe, expect, it } from 'vitest';
import { loadView, saveView } from './lastView';

const fallback = { lat: 51.5, lon: -0.1, zoom: 13 };

describe('lastView', () => {
  it('returns the saved view', () => {
    saveView(localStorage, { lat: 50.8, lon: -0.14, zoom: 15 });
    expect(loadView(localStorage, fallback)).toEqual({ lat: 50.8, lon: -0.14, zoom: 15 });
  });

  it('falls back on missing, corrupt or out-of-range data, or no storage', () => {
    localStorage.clear();
    expect(loadView(localStorage, fallback)).toEqual(fallback);
    localStorage.setItem('skate-spot-finder:view', '{not json');
    expect(loadView(localStorage, fallback)).toEqual(fallback);
    localStorage.setItem('skate-spot-finder:view', JSON.stringify({ lat: 99, lon: 0, zoom: 3 }));
    expect(loadView(localStorage, fallback)).toEqual(fallback);
    expect(loadView(null, fallback)).toEqual(fallback);
  });
});
