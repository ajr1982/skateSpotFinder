import { describe, expect, it } from 'vitest';
import { bboxKey, containsBBox, isInBBox, parseBBox, parseBBoxKey, snapBBox } from './bbox.js';

describe('parseBBox', () => {
  it('parses four comma-separated numbers', () => {
    expect(parseBBox('-0.15,51.48,-0.1,51.52')).toEqual({
      ok: true,
      bbox: [-0.15, 51.48, -0.1, 51.52],
    });
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['three values', '1,2,3'],
    ['five values', '1,2,3,4,5'],
    ['non-numeric', 'a,51,0,52'],
    ['blank value', ',51,0,52'],
    ['longitude out of range', '-181,51,0,52'],
    ['latitude out of range', '0,51,1,91'],
    ['min equal to max', '0,51,0,52'],
    ['min greater than max', '0,52,1,51'],
  ])('rejects %s', (_label, raw) => {
    expect(parseBBox(raw).ok).toBe(false);
  });
});

describe('snapBBox', () => {
  it('rounds outward to the 0.1° grid', () => {
    expect(snapBBox([-0.15, 51.48, -0.11, 51.52])).toEqual([-0.2, 51.4, -0.1, 51.6]);
  });

  it('leaves values already on the grid unchanged, despite float noise', () => {
    expect(snapBBox([0.1, 0.2, 0.30000000000000004, 0.7])).toEqual([0.1, 0.2, 0.3, 0.7]);
  });

  it('gives nearby boxes in the same cells the same key', () => {
    const a = bboxKey(snapBBox([-0.14, 51.47, -0.11, 51.51]));
    const b = bboxKey(snapBBox([-0.13, 51.45, -0.12, 51.53]));
    expect(a).toBe(b);
  });

  it('clamps to world bounds', () => {
    expect(snapBBox([-179.95, -89.95, 179.95, 89.95])).toEqual([-180, -90, 180, 90]);
  });
});

describe('parseBBoxKey', () => {
  it('reverses bboxKey', () => {
    expect(parseBBoxKey(bboxKey([-0.2, 51.4, 0, 51.6]))).toEqual([-0.2, 51.4, 0, 51.6]);
  });

  it.each(['', '1,2,3', '1,2,3,x'])('returns null for %j', (key) => {
    expect(parseBBoxKey(key)).toBeNull();
  });
});

describe('containsBBox', () => {
  const outer: [number, number, number, number] = [-0.2, 51.4, 0, 51.6];

  it('contains itself and smaller boxes inside it', () => {
    expect(containsBBox(outer, outer)).toBe(true);
    expect(containsBBox(outer, [-0.2, 51.4, -0.1, 51.6])).toBe(true);
  });

  it('tolerates float noise from rounding', () => {
    expect(containsBBox(outer, [-0.2 + 1e-12, 51.4, 0.1 - 0.1, 51.6])).toBe(true);
  });

  it('does not contain a box that crosses any edge', () => {
    expect(containsBBox(outer, [-0.3, 51.4, 0, 51.6])).toBe(false);
    expect(containsBBox(outer, [-0.2, 51.3, 0, 51.6])).toBe(false);
    expect(containsBBox(outer, [-0.2, 51.4, 0.1, 51.6])).toBe(false);
    expect(containsBBox(outer, [-0.2, 51.4, 0, 51.7])).toBe(false);
  });
});

describe('isInBBox', () => {
  it('includes points on the edges and excludes points outside', () => {
    const box: [number, number, number, number] = [-0.2, 51.4, 0, 51.6];
    expect(isInBBox(box, 51.4, -0.2)).toBe(true);
    expect(isInBBox(box, 51.5, -0.1)).toBe(true);
    expect(isInBBox(box, 51.5, 0.01)).toBe(false);
    expect(isInBBox(box, 51.61, -0.1)).toBe(false);
  });
});
