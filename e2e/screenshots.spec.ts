import { expect, test, type Page } from '@playwright/test';
import type { Spot, WeatherHour, WeatherResponse } from '@skate/shared';

// Not a test: `npm run screenshots` runs this to make the README images in docs/screenshots.
// Sample spots and weather (invented names) so the images are the same every time; real
// map tiles so they look like the real thing. Runs on the production build, which has the
// service worker for the offline shot.

const HOUR_MS = 60 * 60 * 1000;
const OUT = 'docs/screenshots';

const SPOTS: Spot[] = [
  {
    id: 'node/101',
    name: 'Riverside Undercroft',
    kind: 'street',
    lat: 51.5068,
    lon: -0.1166,
    tags: { surface: 'concrete', lit: 'yes', covered: 'yes' },
  },
  {
    id: 'way/102',
    name: 'Stockwell Bowl',
    kind: 'park',
    lat: 51.472,
    lon: -0.1196,
    tags: { surface: 'concrete', lit: 'no' },
  },
  {
    id: 'way/103',
    name: 'Waterloo Indoor Park',
    kind: 'park',
    lat: 51.5013,
    lon: -0.1137,
    tags: { indoor: 'yes', opening_hours: 'Mo-Su 10:00-22:00' },
  },
  { id: 'way/104', name: 'Bermondsey Bowl', kind: 'park', lat: 51.497, lon: -0.04, tags: {} },
  {
    id: 'node/105',
    name: 'Battersea Banks',
    kind: 'street',
    lat: 51.479,
    lon: -0.158,
    tags: { surface: 'asphalt' },
  },
  {
    id: 'node/106',
    name: 'Kennington Ledges',
    kind: 'street',
    lat: 51.488,
    lon: -0.106,
    tags: { surface: 'paving_stones', lit: 'yes' },
  },
];

/** Dry in the middle cells, raining in the east, wet from earlier rain in the west. */
function weather(lat: number, lon: number): WeatherResponse {
  const currentHour = Math.floor(Date.now() / HOUR_MS) * HOUR_MS;
  const raining = lon > -0.05;
  const wet = lon < -0.15;
  const hours: WeatherHour[] = [];
  for (let offset = -30; offset <= 24 * 7; offset++) {
    const day = Math.floor((offset + 30) / 24);
    const rainNow = raining && offset >= 0 && offset <= 4;
    const rainEarlier = wet && offset >= -3 && offset <= -1;
    // Some rain on a couple of later days, so the week strip isn't all green.
    const rainLater = (day === 3 || day === 5) && offset % 24 >= 8 && offset % 24 <= 13;
    hours.push({
      time: currentHour + offset * HOUR_MS,
      temperatureC: 14,
      precipitationMm: rainNow || rainEarlier || rainLater ? 1.5 : 0,
      windKmh: 12,
      humidityPct: 65,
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

async function mockSampleApi(page: Page) {
  await page.route('**/api/auth/me', (route) => route.fulfill({ json: { user: null } }));
  await page.route('**/api/spots?*', (route) =>
    route.fulfill({ json: { spots: SPOTS, fetchedAt: new Date().toISOString(), stale: false } }),
  );
  await page.route('**/api/weather?*', (route) => {
    const params = new URL(route.request().url()).searchParams;
    return route.fulfill({ json: weather(Number(params.get('lat')), Number(params.get('lon'))) });
  });
  // Start over central-south London, where the sample spots are.
  await page.addInitScript(() =>
    localStorage.setItem(
      'skate-spot-finder:view',
      JSON.stringify({ lat: 51.492, lon: -0.1, zoom: 12 }),
    ),
  );
}

async function settle(page: Page) {
  await expect(page.locator('.panel__status')).toContainText('good to skate now');
  await page.waitForLoadState('networkidle'); // tiles
}

test.describe('mobile', () => {
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true });

  test('list, details and offline', async ({ page, context }) => {
    await mockSampleApi(page);
    await page.goto('/');
    await settle(page);
    await page.screenshot({ path: `${OUT}/mobile-list.png` });

    await page.getByRole('button', { name: /Riverside Undercroft/ }).click();
    await expect(page.locator('.best-time')).toBeVisible();
    await page.locator('.panel').evaluate((panel) => (panel.scrollTop = 0));
    await page.screenshot({ path: `${OUT}/mobile-details.png` });

    // Offline: the shell from the service worker, data from the stored cache. Tiles from the
    // very first load came before the worker was running, so load once more to cache them.
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.reload();
    await settle(page);
    await page.waitForFunction(() =>
      (localStorage.getItem('skate-spot-finder:queries') ?? '').includes('precipitationMm'),
    );
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('Offline', { exact: true })).toBeVisible();
    await page.waitForTimeout(1000);
    await page.screenshot({ path: `${OUT}/mobile-offline.png` });
  });
});

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('details beside the map', async ({ page }) => {
    await mockSampleApi(page);
    await page.goto('/');
    await settle(page);
    await page.getByRole('button', { name: /Stockwell Bowl/ }).click();
    await expect(page.locator('.best-time')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: `${OUT}/desktop-details.png` });
  });
});
