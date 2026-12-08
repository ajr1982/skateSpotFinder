import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Spot } from '@skate/shared';
import type { ScoredSpot } from './scoring';
import { SavedView, savedStatus } from './SavedView';

const spot = (name: string): Spot => ({ id: name, name, kind: 'park', lat: 0, lon: 0, tags: {} });
const go: ScoredSpot = {
  spot: spot('A'),
  result: { score: 90, label: 'Go', reason: 'Dry' },
  weather: 'ready',
};
const no: ScoredSpot = {
  spot: spot('B'),
  result: { score: 5, label: 'No', reason: 'Raining' },
  weather: 'ready',
};

const props = {
  mode: 'device' as const,
  isPending: false,
  isError: false,
  onRetry: vi.fn(),
  onSelect: vi.fn(),
  onAddSpot: vi.fn(),
  onAccount: vi.fn(),
};

describe('SavedView', () => {
  it('lists saved spots in the order given (best first)', () => {
    render(<SavedView {...props} spots={[go, no]} />);

    expect(screen.getAllByRole('button', { name: /^(Go|No):/ }).map((b) => b.textContent)).toEqual([
      expect.stringContaining('A'),
      expect.stringContaining('B'),
    ]);
  });

  it('explains what to do when nothing is saved, and offers sign-in on this device', () => {
    render(<SavedView {...props} spots={[]} />);

    expect(screen.getByText(/No saved spots yet/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(props.onAccount).toHaveBeenCalled();
  });

  it('offers a retry when saved spots fail to load', () => {
    render(<SavedView {...props} isError spots={[]} />);

    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(props.onRetry).toHaveBeenCalled();
  });

  it('says the spots are in the account when signed in', () => {
    render(<SavedView {...props} mode="account" spots={[]} />);

    expect(screen.getByText('Saved to your account.')).toBeInTheDocument();
  });
});

describe('savedStatus', () => {
  it('says when saved spots could not be loaded', () => {
    expect(savedStatus([], false, true)).toBe('Couldn’t load your saved spots.');
  });

  it('counts saved spots and those good to skate now', () => {
    expect(savedStatus([], true)).toBe('Loading saved spots…');
    expect(savedStatus([], false)).toBe('No saved spots.');
    expect(savedStatus([go, no], false)).toBe('2 saved spots, 1 good to skate now.');
    expect(savedStatus([no], false)).toBe('1 saved spot, none good to skate right now.');
    expect(savedStatus([{ ...go, result: null, weather: 'loading' }], false)).toBe(
      '1 saved spot. Checking the weather…',
    );
  });
});
