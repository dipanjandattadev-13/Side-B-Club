import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;
const baseURL = `http://localhost:${PORT}`;

/* End-to-end tests run against the production build (`dist/`) served by
   `vite preview`, so they exercise the same asset URLs, generated content
   and hashed bundles that ship. Run `npm run build` first (CI does).
   System Chrome is used because the Playwright browser download is skipped
   in this workspace; set PLAYWRIGHT_CHANNEL=chromium to use a bundled one. */
const channel = process.env.PLAYWRIGHT_CHANNEL || 'chrome';

export default defineConfig({
  testDir: 'tests/e2e',
  testMatch: /.*\.spec\.js/,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    channel,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  },
  projects: [
    {
      name: 'desktop-1440',
      use: { ...devices['Desktop Chrome'], channel, viewport: { width: 1440, height: 900 } },
    },
    {
      name: 'mobile-390',
      use: { ...devices['Desktop Chrome'], channel, viewport: { width: 390, height: 844 }, isMobile: false },
    },
  ],
  webServer: {
    command: `npm run preview -- --strictPort --port ${PORT}`,
    url: baseURL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
