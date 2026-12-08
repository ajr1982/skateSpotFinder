import { expect, test } from '@playwright/test';
import { mockApi } from './fixtures';

// Runs against the production build (see playwright.config.ts): that's where the service
// worker and the web app manifest exist.

test('is installable: linked manifest with icons', async ({ page, request }) => {
  await mockApi(page);
  await page.goto('/');

  const href = await page.locator('link[rel="manifest"]').getAttribute('href');
  const manifest = (await (await request.get(href ?? '')).json()) as {
    name: string;
    display: string;
    icons: Array<{ src: string; sizes: string; purpose?: string }>;
  };
  expect(manifest.name).toBe('Skate Spot Finder');
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.map((icon) => icon.sizes)).toEqual(['192x192', '512x512', '512x512']);
  for (const icon of manifest.icons) {
    expect((await request.get(icon.src)).headers()['content-type']).toBe('image/png');
  }
});

test('works offline with the spots and forecast seen last time', async ({ page, context }) => {
  // Tiles go through the service worker, so route them for the whole context.
  await context.route('https://tile.openstreetmap.org/**', (route) =>
    route.fulfill({ status: 204 }),
  );
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByText('2 spots in view, 1 good to skate now.')).toBeVisible();
  await page.getByRole('button', { name: /London Plaza, Street spot/ }).click();
  await expect(page.locator('.panel--details')).toContainText('Good to skate now');
  // Wait until the service worker is active (it controls the page from the next load: with
  // update prompts it doesn't take over a page already open) and the query cache is saved.
  await page.evaluate(() => navigator.serviceWorker.ready);
  // Spots and weather arrive separately, and writes are throttled, so wait for both.
  await page.waitForFunction(() => {
    const stored = localStorage.getItem('skate-spot-finder:queries') ?? '';
    return stored.includes('London Plaza') && stored.includes('precipitationMm');
  });

  await context.setOffline(true);
  await page.reload();

  // The app shell came from the service worker, and the data from the saved query cache.
  await expect(page.getByText('Offline', { exact: true })).toBeVisible();
  const status = page.locator('.panel__status');
  await expect(status).toContainText('Offline. 2 spots in view, 1 good to skate now.');
  await expect(status).toContainText('Last updated');

  await page.getByRole('button', { name: /London Plaza, Street spot/ }).click();
  const details = page.locator('.panel--details');
  await expect(details).toContainText('Good to skate now');
  await expect(details).toContainText('Forecast last updated');

  // Things that need the network say so instead of hanging.
  await page.getByLabel('Search for a town or city').fill('Brighton');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByText(/Search needs a connection/)).toBeVisible();
});
