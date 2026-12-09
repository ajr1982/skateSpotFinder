import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

test('scores spots, lists the best first, and moves to a searched place', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');

  const spotsPanel = page.getByRole('region', { name: 'Spots in view' });
  await expect(page.locator('.leaflet-container')).toBeVisible();
  await expect(spotsPanel.getByRole('status')).toHaveText('2 spots in view, 1 good to skate now.');

  // Best first: the dry plaza (Go) above the rained-on skatepark (No).
  const items = spotsPanel.getByRole('listitem');
  await expect(items.nth(0).getByRole('button')).toHaveAccessibleName(
    'Go: London Plaza, Street spot. Dry for 24h+, light wind',
  );
  await expect(items.nth(1).getByRole('button')).toHaveAccessibleName(
    'No: London Skatepark, Skate park. Raining now',
  );

  // Markers show the score as a symbol as well as a colour.
  await expect(page.locator('.spot-marker')).toHaveCount(2);
  await expect(page.locator('.spot-marker.score-badge--go')).toHaveText('✓');
  await expect(page.locator('.spot-marker.score-badge--no')).toHaveText('✕');

  await page.getByLabel('Search for a town or city').fill('Brighton');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: 'Brighton, England, United Kingdom' }).click();

  await expect(page.getByRole('heading', { name: 'Spots in view' })).toBeFocused();
  // Wait for Brighton's weather, so the list is in its final order.
  await expect(
    spotsPanel.getByRole('button', { name: /Brighton Skatepark, Skate park/ }),
  ).toHaveAccessibleName(/^No: /);
});

test('opens spot details from a marker and from the list', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByText('2 spots in view, 1 good to skate now.')).toBeVisible();
  // The details region is named after the spot (aria-labelledby its heading).
  const details = page.locator('.panel--details');

  // A marker opens the details. (Done first, while the map isn't moving: selecting from the
  // list pans the map, and the fixture re-centres its spots on each new area.)
  await page.locator('.spot-marker.score-badge--no').click();
  await expect(details.getByRole('heading', { name: 'London Skatepark' })).toBeFocused();
  await expect(details).toContainText('Next good window');
  await expect(page.locator('.spot-marker--selected')).toHaveCount(1);

  // Escape goes back, with focus on that spot's row.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: /London Skatepark, Skate park/ })).toBeFocused();

  // The list opens the same details.
  await page.getByRole('button', { name: /London Plaza, Street spot/ }).click();
  await expect(details.getByRole('heading', { name: 'London Plaza' })).toBeFocused();
  await expect(details).toContainText('Street spot');
  await expect(details.getByRole('link', { name: /View on OpenStreetMap/ })).toHaveAttribute(
    'href',
    'https://www.openstreetmap.org/node/1',
  );
  await expect(details).toContainText('Good to skate now');
  await expect(details.getByRole('listitem')).toHaveCount(3); // today, tomorrow, the day after

  await details.getByRole('button', { name: 'Back to spots' }).click();
  await expect(page.getByRole('button', { name: /London Plaza, Street spot/ })).toBeFocused();
});

test('draws each marker where its spot is', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByText('2 spots in view, 1 good to skate now.')).toBeVisible();

  // The fixture puts the plaza at the centre of the area the map asked for, so its marker
  // must be at the map's centre. (A CSS override once stacked markers in normal flow, so every
  // marker after the first was drawn lower than its spot; clicking them opened the wrong spot.)
  const map = await page.locator('.map').boundingBox();
  const plaza = await page.locator('.spot-marker.score-badge--go').boundingBox();
  const park = await page.locator('.spot-marker.score-badge--no').boundingBox();
  if (!map || !plaza || !park) throw new Error('map or markers missing');
  const centre = (box: { x: number; y: number; width: number; height: number }) => ({
    x: box.x + box.width / 2,
    y: box.y + box.height / 2,
  });
  expect(Math.abs(centre(plaza).x - centre(map).x)).toBeLessThan(3);
  expect(Math.abs(centre(plaza).y - centre(map).y)).toBeLessThan(3);
  // The skatepark is 0.03° west and 0.002° north. At zoom 13 a degree of longitude is
  // 256 × 2^13 / 360 ≈ 5825 px, and of latitude about 1.6 times that at London (Mercator).
  const pxPerDegLon = (256 * 2 ** 13) / 360;
  const pxPerDegLat = pxPerDegLon / Math.cos((51.5 * Math.PI) / 180);
  expect(Math.abs(centre(park).x - (centre(map).x - 0.03 * pxPerDegLon))).toBeLessThan(4);
  expect(Math.abs(centre(park).y - (centre(map).y - 0.002 * pxPerDegLat))).toBeLessThan(4);
});

test('asks the user to zoom in when the view is too large', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByText(/^2 spots in view/)).toBeVisible();

  for (let i = 0; i < 4; i++) {
    await page.getByRole('button', { name: 'Zoom out' }).click();
    // Leaflet ignores zoom clicks while a zoom animation is running.
    await expect(page.locator('.leaflet-zoom-anim')).toHaveCount(0);
  }

  await expect(page.getByText('Zoom in to see spots.')).toBeVisible();
});

test('saves a spot with a note on this device, and keeps it after a reload', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await page.getByRole('button', { name: /London Plaza, Street spot/ }).click();

  const details = page.locator('.panel--details');
  await details.getByRole('button', { name: 'Save spot' }).click();
  await expect(details.getByRole('button', { name: 'Remove from saved' })).toBeFocused();
  await details.getByLabel('Private note').fill('good ledge, security after 6pm');
  await details.getByRole('button', { name: 'Save note' }).click();
  await expect(details.getByText('Note saved.')).toBeVisible();

  // IndexedDB survives a reload.
  await page.reload();
  await page.getByRole('button', { name: 'Saved (1)' }).click();
  await expect(page.getByRole('heading', { name: 'Saved spots' })).toBeVisible();
  await expect(page.getByText('Saved on this device.')).toBeVisible();
  await page.getByRole('button', { name: /^Go: London Plaza/ }).click();
  await expect(details.getByLabel('Private note')).toHaveValue('good ledge, security after 6pm');
});

test('adds a custom spot at the crosshair', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.locator('.spot-marker')).toHaveCount(2);

  await page.getByRole('button', { name: 'Saved (0)' }).click();
  await page.getByRole('button', { name: 'Add a spot' }).click();
  await expect(page.getByRole('heading', { name: 'Add a spot' })).toBeFocused();
  await expect(page.locator('.map-crosshair')).toBeVisible();

  // Searching moves the pin, and focus goes back into the form (the results list closes).
  await page.getByLabel('Search for a town or city').fill('Brighton');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('button', { name: 'Brighton, England, United Kingdom' }).click();
  await expect(page.getByLabel('Name')).toBeFocused();
  await expect(page.getByText('Pin moved to Brighton.')).toBeAttached();

  await page.getByLabel('Name').fill('Car park ledge');
  await page.getByRole('button', { name: 'Save here' }).click();

  // Back in the Saved list, on the new spot's row; it's on the map too, with a star.
  await expect(page.getByRole('button', { name: /Car park ledge, Street spot/ })).toBeFocused();
  await expect(page.locator('.map-crosshair')).toHaveCount(0);
  await expect(page.locator('.spot-marker')).toHaveCount(3);
  await expect(page.locator('.spot-marker__saved')).toHaveCount(1);

  // Deleting asks first, then announces it and returns to the list.
  await page.getByRole('button', { name: /Car park ledge, Street spot/ }).click();
  await page.getByRole('button', { name: 'Delete this spot' }).click();
  await expect(page.getByRole('button', { name: 'Keep it' })).toBeFocused();
  await page.getByRole('button', { name: 'Yes, delete' }).click();
  await expect(page.getByText('Car park ledge deleted.')).toBeAttached();
  await expect(page.getByRole('heading', { name: 'Saved spots' })).toBeFocused();
  await expect(page.locator('.spot-marker__saved')).toHaveCount(0);
});

test("moves this device's saved spots into the account on sign-in", async ({ page }) => {
  const accountSpots = await mockApi(page);
  await page.goto('/');
  await page.getByRole('button', { name: /London Plaza, Street spot/ }).click();
  await page.getByRole('button', { name: 'Save spot' }).click();
  await expect(page.getByRole('button', { name: 'Remove from saved' })).toBeVisible();

  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.getByLabel('Username').fill('alex');
  await page.getByLabel('Password').fill('correct horse');
  await page.getByRole('button', { name: 'Sign in', exact: true }).last().click();

  await expect(page.getByText('Signed in. Moved 1 saved spot from this device.')).toBeVisible();
  expect(accountSpots.map((spot) => spot.osmId)).toEqual(['node/1']);

  // Closing the account view returns focus to the button that opened it.
  await page.getByRole('button', { name: 'Back to spots' }).click();
  await expect(page.getByRole('button', { name: 'Account' })).toBeFocused();
  await page.getByRole('button', { name: 'Saved (1)' }).click();
  await expect(page.getByText('Saved to your account.')).toBeVisible();
  await expect(page.getByRole('button', { name: /London Plaza/ })).toBeVisible();
});
