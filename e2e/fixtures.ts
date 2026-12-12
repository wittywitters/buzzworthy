// Import `test` and `expect` from here, not from @playwright/test.
import { type Browser, type BrowserContext, devices, expect, type Page, test as base } from "@playwright/test";

type OpenPage = (path?: string) => Promise<Page>;

interface Fixtures {
  /** Makes a peer ID no other test uses: they all share one PeerServer and run at the same time. */
  uniqueId: (label: string) => string;
  /** Opens the site in a browser context of its own, so each player has separate storage. */
  newPlayer: OpenPage;
  /** Like newPlayer, with a phone's screen size and touch. */
  newPhone: OpenPage;
}

/** Opens pages in contexts of their own, and closes them when the test is done. */
async function withPages(browser: Browser, options: Parameters<Browser["newContext"]>[0], use: (open: OpenPage) => Promise<void>) {
  const contexts: BrowserContext[] = [];
  await use(async (path = "") => {
    const context = await browser.newContext(options);
    contexts.push(context);
    const page = await context.newPage();
    await page.goto(path);
    return page;
  });
  await Promise.all(contexts.map((context) => context.close()));
}

export const test = base.extend<Fixtures>({
  uniqueId: async ({}, use) => {
    const run = crypto.randomUUID();
    await use((label) => `e2e-${run}-${label}`);
  },
  newPlayer: ({ browser }, use) => withPages(browser, {}, use),
  newPhone: ({ browser }, use) => withPages(browser, devices["Pixel 7"], use),
});

export { expect };

// --- Steps shared by tests ------------------------------------------------

/** Press "Create room" on a page showing #/host. Returns the room code. */
export async function createRoom(host: Page): Promise<string> {
  await host.getByRole("button", { name: "Create room" }).click();
  const code = host.locator(".code");
  await expect(code).toHaveText(/^[A-HJKMNP-Z]{4}$/);
  return code.innerText();
}

/** Type a name on a page showing #/play?room=... and press Join. */
export async function join(phone: Page, name: string): Promise<void> {
  await phone.getByLabel("Your name").fill(name);
  await phone.getByRole("button", { name: "Join" }).tap();
}
