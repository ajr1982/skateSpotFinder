import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AddSpotView } from './AddSpotView';

describe('AddSpotView', () => {
  const centre = () => ({ lat: 51.5, lon: -0.1 });

  it('focuses its heading and saves a spot at the map centre', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <AddSpotView getCentre={centre} pin="51.500, -0.100" onSave={onSave} onCancel={vi.fn()} />,
    );

    expect(screen.getByRole('heading', { name: 'Add a spot' })).toHaveFocus();
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Car park ledge ' } });
    fireEvent.click(screen.getByLabelText('Skate park'));
    fireEvent.click(screen.getByLabelText(/Indoor or covered/));
    fireEvent.change(screen.getByLabelText('Private note'), { target: { value: 'quiet' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save here' }));

    await vi.waitFor(() => expect(onSave).toHaveBeenCalled());
    expect(onSave).toHaveBeenCalledWith({
      osmId: null,
      name: 'Car park ledge',
      kind: 'park',
      lat: 51.5,
      lon: -0.1,
      tags: { covered: 'yes' },
      note: 'quiet',
    });
  });

  it('needs a name, and says so', () => {
    const onSave = vi.fn();
    render(
      <AddSpotView getCentre={centre} pin="51.500, -0.100" onSave={onSave} onCancel={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save here' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Give the spot a name.');
    expect(screen.getByLabelText('Name')).toHaveFocus();
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription('Give the spot a name.');
    expect(screen.getByText('Pin at 51.500, -0.100.')).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });

  it('explains when the map has no centre yet, without blaming the name', () => {
    render(<AddSpotView getCentre={() => null} pin={null} onSave={vi.fn()} onCancel={vi.fn()} />);

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ledge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save here' }));

    expect(screen.getByRole('alert')).toHaveTextContent('The map isn’t ready yet.');
    expect(screen.getByLabelText('Name')).not.toHaveAttribute('aria-invalid');
  });

  it('shows a failed save', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('Request failed (500)'));
    render(
      <AddSpotView getCentre={centre} pin="51.500, -0.100" onSave={onSave} onCancel={vi.fn()} />,
    );

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Ledge' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save here' }));

    expect(await screen.findByText('Request failed (500)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save here' })).toBeEnabled();
  });
});
