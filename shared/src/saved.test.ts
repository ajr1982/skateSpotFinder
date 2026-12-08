import { describe, expect, it } from 'vitest';
import {
  isCustomSpot,
  NOTE_MAX,
  savedToSpot,
  validateNewSavedSpot,
  validateSavedSpotPatch,
  type SavedSpot,
} from './saved.js';
import { normalizeUsername, validatePassword, validateUsername } from './account.js';

const body = {
  osmId: 'way/123',
  name: '  Stockwell  ',
  kind: 'park',
  lat: 51.47,
  lon: -0.12,
  tags: { surface: 'concrete' },
  note: ' good ledge ',
};

describe('validateNewSavedSpot', () => {
  it('accepts a valid spot and trims text', () => {
    expect(validateNewSavedSpot(body)).toEqual({
      ok: true,
      value: { ...body, name: 'Stockwell', note: 'good ledge' },
    });
  });

  it('treats a missing osmId and note as a custom spot with no note', () => {
    const result = validateNewSavedSpot({ ...body, osmId: undefined, note: undefined });
    expect(result).toMatchObject({ ok: true, value: { osmId: null, note: '' } });
  });

  it('keeps only the tags scoring and details use', () => {
    const result = validateNewSavedSpot({ ...body, tags: { covered: 'yes', amenity: 'x' } });
    expect(result).toMatchObject({ ok: true, value: { tags: { covered: 'yes' } } });
  });

  it.each([
    ['not an object', null],
    ['a blank name', { ...body, name: '   ' }],
    ['a long name', { ...body, name: 'x'.repeat(81) }],
    ['a long note', { ...body, note: 'x'.repeat(NOTE_MAX + 1) }],
    ['a bad osmId', { ...body, osmId: 'javascript:alert(1)' }],
    ['a bad kind', { ...body, kind: 'shop' }],
    ['a bad latitude', { ...body, lat: 91 }],
    ['a string longitude', { ...body, lon: '0' }],
    ['non-string tags', { ...body, tags: { lit: true } }],
  ])('rejects %s', (_case, input) => {
    expect(validateNewSavedSpot(input).ok).toBe(false);
  });
});

describe('validateSavedSpotPatch', () => {
  it('accepts a note or a name', () => {
    expect(validateSavedSpotPatch({ note: ' hi ' })).toEqual({ ok: true, value: { note: 'hi' } });
    expect(validateSavedSpotPatch({ name: 'New' })).toEqual({ ok: true, value: { name: 'New' } });
  });

  it('rejects an empty patch or bad values', () => {
    expect(validateSavedSpotPatch({}).ok).toBe(false);
    expect(validateSavedSpotPatch({ note: 5 }).ok).toBe(false);
    expect(validateSavedSpotPatch({ name: '' }).ok).toBe(false);
  });
});

describe('savedToSpot', () => {
  const saved: SavedSpot = {
    id: '7',
    osmId: null,
    name: 'Car park ledge',
    kind: 'street',
    lat: 1,
    lon: 2,
    tags: {},
    note: '',
    createdAt: '2026-06-01T12:00:00.000Z',
  };

  it('uses the OSM id when there is one, so it matches the OSM spot', () => {
    expect(savedToSpot({ ...saved, osmId: 'node/5' }).id).toBe('node/5');
  });

  it('gives custom spots a custom/ id', () => {
    const spot = savedToSpot(saved);
    expect(spot.id).toBe('custom/7');
    expect(isCustomSpot(spot)).toBe(true);
  });
});

describe('account validation', () => {
  it('normalises usernames to lower case', () => {
    expect(normalizeUsername('  Alex ')).toBe('alex');
    expect(validateUsername('Alex_1')).toBeNull();
  });

  it.each(['ab', 'x'.repeat(31), 'has space', 'émile'])('rejects the username %j', (name) => {
    expect(validateUsername(name)).not.toBeNull();
  });

  it('checks password length without trimming', () => {
    expect(validatePassword('       a')).toBeNull();
    expect(validatePassword('short')).not.toBeNull();
    expect(validatePassword('x'.repeat(129))).not.toBeNull();
  });
});
