import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import type { Spot, WeatherHour, WeatherResponse } from '@skate/shared';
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

function renderDetails(body: WeatherResponse | null, onBack = vi.fn()) {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        body ? Response.json(body) : Response.json({ error: 'down' }, { status: 502 }),
      ),
  );
  renderWithQuery(<SpotDetails spot={spot} now={NOW} userPosition={null} onBack={onBack} />);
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
        onBack={vi.fn()}
      />,
    );

    expect(screen.getByText(/Indoor, so the weather doesn't matter/)).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Best time this week' })).toBeNull();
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
