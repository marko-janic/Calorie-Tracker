import { defineConfig } from '@playwright/test';

const PORT = 4173;

// Every screen is shot in these four variants. Each one is a project, so it has its own baselines.
const VARIANTS = [
  { name: 'mobile-light', viewport: { width: 390, height: 844 }, colorScheme: 'light' },
  { name: 'mobile-dark', viewport: { width: 390, height: 844 }, colorScheme: 'dark' },
  { name: 'desktop-light', viewport: { width: 1280, height: 800 }, colorScheme: 'light' },
  { name: 'desktop-dark', viewport: { width: 1280, height: 800 }, colorScheme: 'dark' }
] as const;

// Tests of the behaviour, without screenshots. They would do the same in every variant, so they run once, in a project of their own.
const FUNCTIONAL_TESTS = '**/import-ai.spec.ts';

export default defineConfig({
  testDir: './e2e',
  // A flaky screen is fixed at the cause, not by retrying or loosening the limits
  retries: 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  snapshotPathTemplate: '{testDir}/baselines/{projectName}/{testFileName}/{arg}{ext}',
  expect: {
    toHaveScreenshot: { maxDiffPixelRatio: 0, animations: 'disabled', caret: 'hide' }
  },
  use: {
    baseURL: `http://localhost:${PORT}`,
    browserName: 'chromium',
    deviceScaleFactor: 1,
    locale: 'en-US',
    timezoneId: 'Europe/Vienna',
    serviceWorkers: 'block'
  },
  projects: [
    ...VARIANTS.map(({ name, viewport, colorScheme }) => ({ name, testIgnore: FUNCTIONAL_TESTS, use: { viewport, colorScheme } })),
    { name: 'functional', testMatch: FUNCTIONAL_TESTS, use: { viewport: VARIANTS[0].viewport, colorScheme: VARIANTS[0].colorScheme } }
  ],
  // The static E2E export (npm run e2e:build), not the dev server
  webServer: {
    command: `node e2e/serve.mjs ${PORT}`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI
  }
});
