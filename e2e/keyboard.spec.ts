import { expect, test, type Locator, type Page } from '@playwright/test';
import { mockApi } from './fixtures';

// The whole main flow with the keyboard only, on a phone-sized screen: the list is the
// keyboard equivalent of the map, so everything must be reachable without a pointer.
test.use({ viewport: { width: 375, height: 667 } });

/** Presses Tab until `target` has focus, checking focus is never lost to the page body. */
async function tabTo(page: Page, target: Locator, maxPresses = 60): Promise<void> {
  for (let i = 0; i < maxPresses; i++) {
    if (await target.evaluate((element) => element === document.activeElement)) {
      // A focused control must be on screen, not hidden behind something or scrolled away.
      await expect(target).toBeInViewport();
      return;
    }
    await page.keyboard.press('Tab');
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false);
  }
  throw new Error(`Tab never reached ${target.toString()}`);
}

test('search, open a spot, save it with a note and go back, by keyboard only', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(page.getByText('2 spots in view, 1 good to skate now.')).toBeVisible();

  // Search for a place and choose it: focus moves to the results.
  await tabTo(page, page.getByRole('searchbox', { name: 'Search for a town or city' }));
  await page.keyboard.type('Brighton');
  await page.keyboard.press('Enter');
  await tabTo(page, page.getByRole('button', { name: /^Brighton, England/ }));
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Spots in view' })).toBeFocused();

  // Open a spot from the list: focus moves to its details.
  const row = page.getByRole('button', { name: /Brighton Plaza, Street spot/ });
  await tabTo(page, row);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Brighton Plaza' })).toBeFocused();

  // Save it, and add a private note.
  await tabTo(page, page.getByRole('button', { name: 'Save spot' }));
  await page.keyboard.press('Enter');
  const note = page.getByRole('textbox', { name: 'Private note' });
  await tabTo(page, note);
  await page.keyboard.type('Smooth ledges, busy after 5');
  await tabTo(page, page.getByRole('button', { name: 'Save note' }));
  await page.keyboard.press('Enter');
  await expect(page.getByText('Note saved.')).toBeVisible();

  // Escape goes back to the list, with focus on the same row.
  await page.keyboard.press('Escape');
  await expect(row).toBeFocused();
});
