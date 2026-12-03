import { describe, expect, it } from 'vitest';
import { isWithinSpanLimit } from './index.js';

describe('isWithinSpanLimit', () => {
  it('accepts a box exactly at the limit', () => {
    expect(isWithinSpanLimit([0, 51, 0.5, 51.5])).toBe(true);
  });

  it('rejects a box wider than the limit', () => {
    expect(isWithinSpanLimit([0, 51, 0.51, 51.2])).toBe(false);
  });

  it('rejects a box taller than the limit', () => {
    expect(isWithinSpanLimit([0, 51, 0.2, 51.51])).toBe(false);
  });
});
