// Shared fixtures for the e2e tests: a fake /api, so tests never hit real upstream APIs.
import type { Page } from '@playwright/test';
import type {
  GeocodeResponse,
  NewSavedSpot,
  SavedSpot,
  Spot,
  SpotsResponse,
  WeatherHour,
  WeatherResponse,
} from '@skate/shared';

const HOUR_MS = 60 * 60 * 1000;

// Fixture spots are placed around the centre of whatever area is requested, named after
// the city it falls in, so the test can tell which area the app asked for. The skatepark is
// 0.03° west, which puts it in a different 0.1° weather cell from the plaza.
function fixtureSpots(bbox: string): Spot[] {
  const [minLon, minLat, maxLon, maxLat] = bbox.split(',').map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const lat = (minLat + maxLat) / 2;
  const lon = (minLon + maxLon) / 2;
  const city = lat < 51.2 ? 'Brighton' : 'London';
  return [
    { id: 'node/1', name: `${city} Plaza`, kind: 'street', lat, lon, tags: {} },
    {
      id: 'way/2',
      name: `${city} Skatepark`,
      kind: 'park',
      lat: lat + 0.002,
      lon: lon - 0.03,
      tags: {},
    },
  ];
}

/** Hourly weather around the real current time: dry, or raining now and for the next few hours. */
function fixtureWeather(lat: number, lon: number, raining: boolean): WeatherResponse {
  const currentHour = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
  const hours: WeatherHour[] = [];
  for (let offset = -30; offset <= 48; offset++) {
    hours.push({
      time: currentHour + offset * HOUR_MS,
      temperatureC: 15,
      precipitationMm: raining && offset >= 0 && offset <= 3 ? 2 : 0,
      windKmh: 10,
      humidityPct: 60,
    });
  }
  return {
    lat,
    lon,
    hours,
    utcOffsetSeconds: 0,
    fetchedAt: new Date().toISOString(),
    stale: false,
  };
}

/**
 * A stateful fake of the account API: signed out until /api/auth/login succeeds, then
 * /api/saved keeps what's posted to it. Returns what the account holds, for assertions.
 */
async function mockAccount(page: Page) {
  let signedIn = false;
  const accountSpots: SavedSpot[] = [];

  await page.route('**/api/auth/me', (route) =>
    signedIn
      ? route.fulfill({ json: { user: { username: 'alex' } } })
      : route.fulfill({ status: 401, json: { error: 'Not signed in.' } }),
  );
  await page.route('**/api/auth/login', (route) => {
    signedIn = true;
    return route.fulfill({ json: { user: { username: 'alex' } } });
  });
  await page.route('**/api/saved', (route) => {
    if (route.request().method() === 'POST') {
      const spot: SavedSpot = {
        ...(route.request().postDataJSON() as NewSavedSpot),
        id: String(accountSpots.length + 1),
        createdAt: new Date().toISOString(),
      };
      accountSpots.push(spot);
      return route.fulfill({ status: 201, json: spot });
    }
    return route.fulfill({ json: { spots: accountSpots } });
  });
  return accountSpots;
}

export async function mockApi(page: Page) {
  const accountSpots = await mockAccount(page);

  // Keep the test offline and fast: no real map tiles.
  await page.route('https://tile.openstreetmap.org/**', (route) => route.fulfill({ status: 204 }));

  await page.route('**/api/spots?*', (route) => {
    const bbox = new URL(route.request().url()).searchParams.get('bbox') ?? '';
    const body: SpotsResponse = {
      spots: fixtureSpots(bbox),
      fetchedAt: new Date().toISOString(),
      stale: false,
    };
    return route.fulfill({ json: body });
  });

  // The western weather cell (the skatepark's) is raining; the plaza's cell is dry.
  await page.route('**/api/weather?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    const lat = Number(params.get('lat'));
    const lon = Number(params.get('lon'));
    return route.fulfill({ json: fixtureWeather(lat, lon, lon <= -0.15) });
  });

  await page.route('**/api/geocode?*', (route) => {
    const body: GeocodeResponse = {
      results: [
        {
          id: 1,
          name: 'Brighton',
          admin1: 'England',
          country: 'United Kingdom',
          lat: 50.8284,
          lon: -0.1395,
        },
      ],
    };
    return route.fulfill({ json: body });
  });
  return accountSpots;
}
