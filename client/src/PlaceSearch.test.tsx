import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import { PlaceSearch } from './PlaceSearch';
import { renderWithQuery } from './test-utils';

const brighton = {
  id: 1,
  name: 'Brighton',
  admin1: 'England',
  country: 'United Kingdom',
  lat: 50.83,
  lon: -0.14,
};

function search(text: string) {
  fireEvent.change(screen.getByLabelText('Search for a town or city'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Search' }));
}

describe('PlaceSearch', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('says search needs a connection when offline', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderWithQuery(<PlaceSearch onSelect={vi.fn()} />);
    act(() => onlineManager.setOnline(false));

    search('Brighton');

    expect(screen.getByText(/Search needs a connection/)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    act(() => onlineManager.setOnline(true));
  });

  it('searches through our API and lists the results', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ results: [brighton] }));
    vi.stubGlobal('fetch', fetchMock);
    renderWithQuery(<PlaceSearch onSelect={vi.fn()} />);

    search('Brighton');

    expect(
      await screen.findByRole('button', { name: 'Brighton, England, United Kingdom' }),
    ).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/geocode?q=Brighton', expect.anything());
  });

  it('calls onSelect with the chosen place and closes the results', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ results: [brighton] })));
    const onSelect = vi.fn();
    renderWithQuery(<PlaceSearch onSelect={onSelect} />);

    search('Brighton');
    fireEvent.click(await screen.findByRole('button', { name: /Brighton, England/ }));

    expect(onSelect).toHaveBeenCalledWith(brighton);
    expect(screen.queryByRole('list', { name: 'Search results' })).not.toBeInTheDocument();
  });

  it('says so when nothing matches', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ results: [] })));
    renderWithQuery(<PlaceSearch onSelect={vi.fn()} />);

    search('Nowhereville');

    expect(await screen.findByText('No places found for “Nowhereville”.')).toBeInTheDocument();
  });

  it("shows the server's error message when the search fails", async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ error: 'Place search is unavailable right now.' }, { status: 502 }),
        ),
    );
    renderWithQuery(<PlaceSearch onSelect={vi.fn()} />);

    search('Brighton');

    expect(await screen.findByText('Place search is unavailable right now.')).toBeInTheDocument();
  });

  it('does not search for blank input, and says what to do', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    renderWithQuery(<PlaceSearch onSelect={vi.fn()} />);

    search('   ');

    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByText('Type a town or city to search.')).toBeInTheDocument();
  });

  it('announces how many places were found', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ results: [brighton] })));
    renderWithQuery(<PlaceSearch onSelect={vi.fn()} />);

    search('Brighton');

    expect(await screen.findByText(/^1 place found\. Press Tab to choose one/)).toBeInTheDocument();
  });

  it('closes the results on Escape and keeps focus in the input', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ results: [brighton] })));
    renderWithQuery(<PlaceSearch onSelect={vi.fn()} />);

    search('Brighton');
    const result = await screen.findByRole('button', { name: /Brighton, England/ });
    // fireEvent returns false when the default action was prevented: the search input's own
    // Escape would also clear the text.
    expect(fireEvent.keyDown(result, { key: 'Escape' })).toBe(false);

    expect(screen.queryByRole('list', { name: 'Search results' })).not.toBeInTheDocument();
    expect(screen.getByLabelText('Search for a town or city')).toHaveValue('Brighton');
    expect(screen.getByLabelText('Search for a town or city')).toHaveFocus();
  });

  it('retries when the same search is submitted again after an error', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: 'Place search is unavailable.' }, { status: 502 }),
      )
      .mockResolvedValueOnce(Response.json({ results: [brighton] }));
    vi.stubGlobal('fetch', fetchMock);
    renderWithQuery(<PlaceSearch onSelect={vi.fn()} />);

    search('Brighton');
    await screen.findByText('Place search is unavailable.');
    fireEvent.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByRole('button', { name: /Brighton, England/ })).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
