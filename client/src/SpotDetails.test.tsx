import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { onlineManager } from '@tanstack/react-query';
import type { SavedSpot, Spot, WeatherHour, WeatherResponse } from '@skate/shared';
import { readableTagValue, SpotDetails, spotFacts } from './SpotDetails';
import { renderWithQuery } from './test-utils';

const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.parse('2026-06-01T12:30:00Z');

const spot: Spot = {
  id: 'way/123',
  name: 'Stockwell Skatepark',
  kind: 'park',
  lat: 51.47,
  lon: -0.12,
  tags: { surface: 'concrete', lit: 'yes', opening_hours: 'Mo-Su 08:00-21:00' },
};

/** Dry until `rainFromHour` hours after the current one, then raining for the rest. */
function weather(rainFromHour = Infinity): WeatherResponse {
  const hours: WeatherHour[] = [];
  for (let offset = -24; offset <= 7 * 24; offset++) {
    hours.push({
      time: Date.parse('2026-06-01T12:00:00Z') + offset * HOUR_MS,
      temperatureC: 15,
      precipitationMm: offset >= rainFromHour ? 2 : 0,
      windKmh: 10,
      humidityPct: 60,
    });
  }
  return { lat: 51.5, lon: -0.1, hours, utcOffsetSeconds: 3600, fetchedAt: '', stale: false };
}

const savedEntry: SavedSpot = {
  id: 'abc',
  osmId: 'way/123',
  name: 'Stockwell Skatepark',
  kind: 'park',
  lat: 51.47,
  lon: -0.12,
  tags: {},
  note: 'good ledge',
  createdAt: '2026-06-01T12:00:00.000Z',
};

const saveProps = () => ({
  saved: undefined as SavedSpot | undefined,
  onSave: vi.fn().mockResolvedValue(undefined),
  onRemove: vi.fn().mockResolvedValue(undefined),
  onSaveNote: vi.fn().mockResolvedValue(undefined),
});

function renderDetails(body: WeatherResponse | null, onBack = vi.fn()) {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        body ? Response.json(body) : Response.json({ error: 'down' }, { status: 502 }),
      ),
  );
  renderWithQuery(
    <SpotDetails spot={spot} now={NOW} userPosition={null} {...saveProps()} onBack={onBack} />,
  );
  return onBack;
}

describe('SpotDetails', () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW }));
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('focuses the spot name and shows its facts and OSM link', async () => {
    renderDetails(weather());

    expect(screen.getByRole('heading', { name: 'Stockwell Skatepark' })).toHaveFocus();
    expect(screen.getByText('Concrete')).toBeInTheDocument();
    expect(screen.getByText('Lit at night')).toBeInTheDocument();
    expect(screen.getByText('Mo-Su 08:00-21:00')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /View on OpenStreetMap/ })).toHaveAttribute(
      'href',
      'https://www.openstreetmap.org/way/123',
    );
    expect(await screen.findByText(/Dry for 24h\+, light wind/)).toBeInTheDocument();
  });

  it('shows the next good window and a summary per day in local time', async () => {
    // Rain from +4h makes +2h and +3h "rain soon", so Go runs 12:00–14:00 UTC (13:00–15:00 at UTC+1).
    renderDetails(weather(4));

    expect(await screen.findByText('Good to skate now, until 15:00.')).toBeInTheDocument();
    const days = screen.getAllByRole('listitem');
    expect(days).toHaveLength(7);
    expect(days[0]).toHaveTextContent('Today');
    expect(days[0]).toHaveTextContent('Go 13:00 to 15:00');
    expect(days[1]).toHaveTextContent('No Go hours');
  });

  it('skips the strip for indoor spots, where every hour would be Go', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(weather())));
    renderWithQuery(
      <SpotDetails
        spot={{ ...spot, tags: { indoor: 'yes' } }}
        now={NOW}
        userPosition={null}
        {...saveProps()}
        onBack={vi.fn()}
      />,
    );

    expect(screen.getByText(/Indoor, so the weather doesn't matter/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Best time this week' })).toBeNull();
  });

  it('says how old the forecast is when offline', async () => {
    renderDetails({ ...weather(), fetchedAt: '2026-06-01T11:00:00.000Z' });
    await screen.findByText(/Dry for 24h\+/);

    act(() => onlineManager.setOnline(false));

    expect(screen.getByText(/Forecast last updated/)).toHaveTextContent(
      /^Forecast last updated .+\.$/,
    );
    // Scores still come from the saved forecast.
    expect(screen.getByText(/Dry for 24h\+/)).toBeInTheDocument();
  });

  it('explains when the forecast is unavailable', async () => {
    renderDetails(null);

    expect(await screen.findByText(/Weather is unavailable right now/)).toBeInTheDocument();
  });

  it('goes back with the Back button or Escape', () => {
    const onBack = renderDetails(weather());

    fireEvent.click(screen.getByRole('button', { name: 'Back to spots' }));
    fireEvent.keyDown(screen.getByRole('heading'), { key: 'Escape' });

    expect(onBack).toHaveBeenCalledTimes(2);
  });
});

describe('SpotDetails saving', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(weather())));
  });
  afterEach(() => vi.unstubAllGlobals());

  it('saves a spot and keeps focus on the same button', async () => {
    const props = saveProps();
    const { rerender } = renderWithQuery(
      <SpotDetails spot={spot} now={NOW} userPosition={null} {...props} onBack={vi.fn()} />,
    );

    const button = screen.getByRole('button', { name: 'Save spot' });
    button.focus();
    fireEvent.click(button);

    expect(await screen.findByText('Saved.')).toBeInTheDocument();
    expect(props.onSave).toHaveBeenCalledOnce();
    rerender(
      <SpotDetails
        spot={spot}
        now={NOW}
        userPosition={null}
        {...props}
        saved={savedEntry}
        onBack={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Remove from saved' })).toBe(button);
    expect(button).toHaveFocus();
  });

  it('shows the note of a saved spot and saves changes to it', async () => {
    const props = { ...saveProps(), saved: savedEntry };
    renderWithQuery(
      <SpotDetails spot={spot} now={NOW} userPosition={null} {...props} onBack={vi.fn()} />,
    );

    const note = screen.getByRole('textbox', { name: 'Private note' });
    expect(note).toHaveValue('good ledge');
    expect(note).toHaveAccessibleDescription(/Only you can see this. 10 of 500 characters/);

    fireEvent.change(note, { target: { value: 'security after 6pm' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save note' }));

    expect(await screen.findByText('Note saved.')).toBeInTheDocument();
    expect(props.onSaveNote).toHaveBeenCalledWith('security after 6pm');
  });

  it('says when saving fails', async () => {
    const props = { ...saveProps(), onSave: vi.fn().mockRejectedValue(new Error('offline')) };
    renderWithQuery(
      <SpotDetails spot={spot} now={NOW} userPosition={null} {...props} onBack={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save spot' }));

    expect(await screen.findByText(/That didn’t work/)).toBeInTheDocument();
  });

  it('asks before removing a spot with a note, with focus on the safe choice', async () => {
    const props = { ...saveProps(), saved: savedEntry };
    renderWithQuery(
      <SpotDetails spot={spot} now={NOW} userPosition={null} {...props} onBack={vi.fn()} />,
    );

    const remove = screen.getByRole('button', { name: 'Remove from saved' });
    fireEvent.click(remove);
    expect(screen.getByRole('group', { name: /Its note will be deleted/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Keep it' })).toHaveFocus();

    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(props.onRemove).not.toHaveBeenCalled();
    expect(remove).toHaveFocus();

    fireEvent.click(remove);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    expect(await screen.findByText('Removed from saved spots.')).toBeInTheDocument();
    expect(props.onRemove).toHaveBeenCalledOnce();
  });

  it('removes a saved spot without a note straight away', async () => {
    const props = { ...saveProps(), saved: { ...savedEntry, note: '' } };
    renderWithQuery(
      <SpotDetails spot={spot} now={NOW} userPosition={null} {...props} onBack={vi.fn()} />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Remove from saved' }));

    expect(await screen.findByText('Removed from saved spots.')).toBeInTheDocument();
  });

  it("doesn't close on Escape while typing a note", () => {
    const onBack = vi.fn();
    renderWithQuery(
      <SpotDetails
        spot={spot}
        now={NOW}
        userPosition={null}
        {...saveProps()}
        saved={savedEntry}
        onBack={onBack}
      />,
    );

    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Private note' }), { key: 'Escape' });

    expect(onBack).not.toHaveBeenCalled();
  });

  it('offers to delete a custom spot, with no OSM link', () => {
    const custom: Spot = { ...spot, id: 'custom/abc', kind: 'street', tags: {} };
    renderWithQuery(
      <SpotDetails
        spot={custom}
        now={NOW}
        userPosition={null}
        {...saveProps()}
        saved={{ ...savedEntry, osmId: null }}
        onBack={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: 'Delete this spot' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /OpenStreetMap/ })).toBeNull();
    expect(screen.getByText('Street spot, added by you')).toBeInTheDocument();
  });
});

describe('spotFacts', () => {
  it('leaves out facts that are not tagged', () => {
    const bare: Spot = { ...spot, kind: 'street', tags: {} };

    expect(spotFacts(bare, null)).toEqual([
      ['Type', 'Street spot'],
      ['Distance', 'Use my location to see the distance'],
    ]);
  });

  it('describes lighting, shelter and distance', () => {
    const tagged: Spot = { ...spot, tags: { lit: 'no', covered: 'roof' } };

    expect(spotFacts(tagged, { lat: 51.47, lon: -0.13 })).toEqual([
      ['Type', 'Skate park'],
      ['Lighting', 'Not lit'],
      ['Shelter', 'Covered'],
      ['Distance', '690 m away'],
    ]);
  });

  it('prefers indoor over covered', () => {
    expect(spotFacts({ ...spot, tags: { indoor: 'yes', covered: 'yes' } }, null)).toContainEqual([
      'Shelter',
      'Indoor',
    ]);
  });
});

describe('readableTagValue', () => {
  it.each([
    ['paving_stones', 'Paving stones'],
    ['concrete:plates', 'Concrete plates'],
    ['wood', 'Wood'],
    ['concrete;asphalt', 'Concrete, asphalt'],
  ])('turns %s into %s', (value, text) => {
    expect(readableTagValue(value)).toBe(text);
  });
});
