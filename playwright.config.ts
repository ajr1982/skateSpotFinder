import { defineConfig, devices } from '@playwright/test';

const PORT = 5174; // Not 5173, so it doesn't collide with a running `npm run dev`.

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  // Only the client runs: /api is mocked in the tests, so the smoke test never hits real upstream APIs.
  webServer: {
    command: `npm run dev -w client -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
  },
});
