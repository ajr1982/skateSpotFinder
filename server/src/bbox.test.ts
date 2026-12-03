import { describe, expect, it } from 'vitest';
import { bboxKey, parseBBox, snapBBox } from './bbox.js';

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
