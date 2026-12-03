import { expect, test, type Page } from '@playwright/test';
import type { GeocodeResponse, Spot, SpotsResponse } from '@skate/shared';

// Fixture spots are placed around the centre of whatever area is requested, named after
// the city it falls in, so the test can tell which area the app asked for.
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
      lon: lon + 0.002,
      tags: {},
    },
  ];
}

async function mockApi(page: Page) {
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
}

test('shows spots on the map and in the list, and moves to a searched place', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');

  const spotsPanel = page.getByRole('region', { name: 'Spots in view' });
  await expect(page.locator('.leaflet-container')).toBeVisible();
  await expect(spotsPanel.getByRole('status')).toHaveText('2 spots in view.');
  await expect(spotsPanel.getByRole('button', { name: 'London Plaza, Street spot' })).toBeVisible();
  await expect(page.locator('path.leaflet-interactive')).toHaveCount(2);

  await page.getByLabel('Search for a town or city').fill('Brighton');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: 'Brighton, England, United Kingdom' }).click();

  await expect(
    spotsPanel.getByRole('button', { name: 'Brighton Skatepark, Skate park' }),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Spots in view' })).toBeFocused();

  await spotsPanel.getByRole('button', { name: 'Brighton Skatepark, Skate park' }).click();
  await expect(page.locator('.leaflet-popup')).toContainText('Brighton Skatepark');
});

test('asks the user to zoom in when the view is too large', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByText('2 spots in view.')).toBeVisible();

  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: 'Zoom out' }).click();
    // Leaflet ignores zoom clicks while a zoom animation is running.
    await expect(page.locator('.leaflet-zoom-anim')).toHaveCount(0);
  }

  await expect(page.getByText('Zoom in to see spots.')).toBeVisible();
});
