import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import type { Spot } from '@skate/shared';
import { keepOrder, SpotList } from './SpotList';
import type { ScoredSpot } from './scoring';

const southbank: Spot = {
  id: 'node/1',
  name: 'Southbank',
  kind: 'street',
  lat: 51.5,
  lon: -0.11,
  tags: {},
};
const stockwell: Spot = {
  id: 'way/2',
  name: 'Stockwell',
  kind: 'park',
  lat: 51.47,
  lon: -0.12,
  tags: {},
};

const scored: ScoredSpot[] = [
  {
    spot: southbank,
    result: { score: 100, label: 'Go', reason: 'Dry for 5h, light wind' },
    weather: 'ready',
  },
  { spot: stockwell, result: null, weather: 'loading' },
];

describe('SpotList', () => {
  it('names each spot with its type, label and reason', () => {
    render(<SpotList spots={scored} onSelect={vi.fn()} />);

    expect(
      screen.getByRole('button', { name: 'Go: Southbank, Street spot. Dry for 5h, light wind' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Checking: Stockwell, Skate park. Weather loading' }),
    ).toBeInTheDocument();
  });

  it('shows the label and reason as visible text too', () => {
    render(<SpotList spots={scored} onSelect={vi.fn()} />);

    expect(screen.getByText('Go')).toBeInTheDocument();
    expect(screen.getByText('Street spot · Dry for 5h, light wind')).toBeInTheDocument();
  });

  it('calls onSelect with the chosen spot', () => {
    const onSelect = vi.fn();
    render(<SpotList spots={scored} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: /Stockwell/ }));

    expect(onSelect).toHaveBeenCalledWith(stockwell);
  });

  it('keeps the row order while focus is in the list, then re-sorts', () => {
    const { rerender } = render(<SpotList spots={scored} onSelect={vi.fn()} />);
    const names = () => screen.getAllByRole('button').map((b) => b.getAttribute('aria-label'));

    act(() => screen.getByRole('button', { name: /Stockwell/ }).focus());
    rerender(<SpotList spots={[...scored].reverse()} onSelect={vi.fn()} />);
    expect(names()[0]).toMatch(/Southbank/);

    act(() => screen.getByRole('button', { name: /Stockwell/ }).blur());
    expect(names()[0]).toMatch(/Stockwell/);
  });

  it('renders nothing when there are no spots', () => {
    const { container } = render(<SpotList spots={[]} onSelect={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
  });
});

describe('keepOrder', () => {
  it('orders by the saved ids and puts new spots last', () => {
    const extra: ScoredSpot = {
      spot: { ...stockwell, id: 'node/3' },
      result: null,
      weather: 'loading',
    };
    const ids = keepOrder([extra, ...scored], ['way/2', 'node/1']).map((s) => s.spot.id);

    expect(ids).toEqual(['way/2', 'node/1', 'node/3']);
  });
});
