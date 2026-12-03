import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import type { Spot } from '@skate/shared';
import { SpotList } from './SpotList';

const spots: Spot[] = [
  { id: 'node/1', name: 'Southbank', kind: 'street', lat: 51.5, lon: -0.11, tags: {} },
  { id: 'way/2', name: 'Stockwell', kind: 'park', lat: 51.47, lon: -0.12, tags: {} },
];

describe('SpotList', () => {
  it('lists each spot as a button with its name and type', () => {
    render(<SpotList spots={spots} onSelect={vi.fn()} />);

    expect(screen.getByRole('button', { name: 'Southbank, Street spot' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Stockwell, Skate park' })).toBeInTheDocument();
  });

  it('calls onSelect with the chosen spot', () => {
    const onSelect = vi.fn();
    render(<SpotList spots={spots} onSelect={onSelect} />);

    fireEvent.click(screen.getByRole('button', { name: /Stockwell/ }));

    expect(onSelect).toHaveBeenCalledWith(spots[1]);
  });

  it('renders nothing when there are no spots', () => {
    const { container } = render(<SpotList spots={[]} onSelect={vi.fn()} />);

    expect(container).toBeEmptyDOMElement();
  });
});
