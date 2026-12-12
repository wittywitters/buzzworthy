import { defineConfig, devices } from "@playwright/test";
import { freePort } from "./e2e/freePort";

// One check over the internet, through the real broker the site uses. Run it by
// hand with `bun run smoke`. CI doesn't, because someone else's server being
// down shouldn't stop a deploy.

const sitePort = (process.env.E2E_SITE_PORT ??= freePort());
const site = `http://127.0.0.1:${sitePort}/buzzworthy/`;

export default defineConfig({
  testDir: "e2e",
  testMatch: "**/*.smoke.ts",
  reporter: "list",
  // Every wait is for the real network. The site itself gives up after 10 and 12 seconds.
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: { ...devices["Desktop Chrome"], baseURL: site, trace: "retain-on-failure" },
  webServer: {
    name: "Vite",
    // No VITE_PEER_* here, so the site picks its broker the way the deployed one does.
    command: `bun --bun vite --host 127.0.0.1 --port ${sitePort} --strictPort`,
    url: site,
    reuseExistingServer: false,
  },
});
