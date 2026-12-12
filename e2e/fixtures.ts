// Import `test` and `expect` from here, not from @playwright/test.
import { type Browser, type BrowserContext, expect, type Page, test as base } from "@playwright/test";

interface Fixtures {
  /** Makes a peer ID no other test uses: they all share one PeerServer and run at the same time. */
  uniqueId: (label: string) => string;
  /** Opens the site in a browser context of its own, so each player has separate storage. */
  newPlayer: (path?: string) => Promise<Page>;
}

export const test = base.extend<Fixtures>({
  uniqueId: async ({}, use) => {
    const run = crypto.randomUUID();
    await use((label) => `e2e-${run}-${label}`);
  },
  newPlayer: async ({ browser }: { browser: Browser }, use) => {
    const contexts: BrowserContext[] = [];
    await use(async (path = "") => {
      const context = await browser.newContext();
      contexts.push(context);
      const page = await context.newPage();
      await page.goto(path);
      return page;
    });
    await Promise.all(contexts.map((context) => context.close()));
  },
});

export { expect };
