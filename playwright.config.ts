import { defineConfig, devices } from '@playwright/test';

const DEV_PORT = 5174; // Not 5173, so it doesn't collide with a running `npm run dev`.
// The offline tests need the production build: the service worker only exists there.
const PREVIEW_PORT = 4175;

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      testIgnore: /(offline|screenshots)\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${DEV_PORT}` },
    },
    {
      name: 'offline',
      testMatch: /offline\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PREVIEW_PORT}` },
    },
    // README images, only with `npm run screenshots` (it sets SCREENSHOTS).
    ...(process.env.SCREENSHOTS
      ? [
          {
            name: 'screenshots',
            testMatch: /screenshots\.spec\.ts/,
            use: { ...devices['Desktop Chrome'], baseURL: `http://localhost:${PREVIEW_PORT}` },
          },
        ]
      : []),
  ],
  // Only the client runs: /api is mocked in the tests, so they never hit real upstream APIs.
  // Both servers start whichever project runs (Playwright has no per-project webServer), so
  // `--project chromium` still builds once; locally, running servers are reused.
  webServer: [
    {
      command: `npm run dev -w client -- --port ${DEV_PORT} --strictPort`,
      url: `http://localhost:${DEV_PORT}`,
      reuseExistingServer: !process.env.CI,
    },
    {
      command: `npm run build -w client && npm run preview -w client -- --port ${PREVIEW_PORT} --strictPort`,
      url: `http://localhost:${PREVIEW_PORT}`,
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
