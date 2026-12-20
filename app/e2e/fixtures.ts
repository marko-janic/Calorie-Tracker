import { expect, test as base, type Page } from '@playwright/test';

import type { EntryInput, ProfileInput } from '../src/domain/types';
import { NOW } from './data';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

export interface App {
  /** Opens a path and waits until the app is idle: database open and migrated, fonts loaded. */
  open: (path: string) => Promise<void>;
  /** Inserts data through the app's own functions (window.__e2e, built with EXPO_PUBLIC_E2E=1). */
  seed: (entries: EntryInput[], profile: ProfileInput | null) => Promise<void>;
}

async function waitUntilIdle(page: Page) {
  await page.waitForFunction(() => window.__e2e?.ready === true);
  await page.waitForLoadState('networkidle');
  await page.evaluate(() => document.fonts.ready);
}

export const test = base.extend<{ app: App; blockedRequests: string[] }>({
  // Hermetic: everything that is not localhost is blocked, and the test fails with the list of URLs
  blockedRequests: [
    async ({ context }, provide) => {
      const blocked: string[] = [];
      await context.route(
        (url) => !LOCAL_HOSTS.has(url.hostname),
        (route) => {
          blocked.push(route.request().url());
          return route.abort('blockedbyclient');
        }
      );
      await provide(blocked);
      expect(blocked, 'Visual tests must not use the network. Stub the request with page.route.').toEqual([]);
    },
    { auto: true }
  ],

  app: async ({ page }, provide) => {
    // Fixed time, with the timers still running
    await page.clock.setFixedTime(NOW);
    await provide({
      open: async (path) => {
        await page.goto(path);
        await waitUntilIdle(page);
      },
      seed: async (entries, profile) => {
        await page.evaluate(([e, p]) => window.__e2e!.seed(e, p), [entries, profile] as const);
      }
    });
  }
});

export { expect };
