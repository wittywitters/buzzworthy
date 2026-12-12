import { defineConfig, devices } from "@playwright/test";

// End-to-end tests: real browsers, the real PeerJS transport, and a PeerServer
// on this computer instead of the public one. Run with `bun run e2e`.

/** A port nobody is using, so several checkouts can run their tests at once. */
function freePort(): string {
  const probe = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const { port } = probe;
  probe.stop(true);
  return String(port);
}

// Playwright loads this file again in every worker. Workers inherit the environment, so they see the same ports.
const sitePort = (process.env.E2E_SITE_PORT ??= freePort());
const peerPort = (process.env.E2E_PEER_PORT ??= freePort());

export default defineConfig({
  testDir: "e2e",
  // Not *.test.ts or *.spec.ts: `bun test` would run those too.
  testMatch: "**/*.e2e.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://127.0.0.1:${sitePort}/buzzworthy/`,
    trace: "retain-on-failure",
    launchOptions: {
      // Chromium hides local addresses behind mDNS names, which CI machines often can't look up.
      args: ["--disable-features=WebRtcHideLocalIpsWithMdns"],
    },
  },
  webServer: [
    {
      name: "PeerServer",
      command: "bun e2e/peerServer.ts",
      url: `http://127.0.0.1:${peerPort}/`,
      reuseExistingServer: false,
    },
    {
      name: "Vite",
      command: `bun --bun vite --host 127.0.0.1 --port ${sitePort} --strictPort`,
      url: `http://127.0.0.1:${sitePort}/buzzworthy/`,
      reuseExistingServer: false,
      env: {
        VITE_PEER_HOST: "127.0.0.1",
        VITE_PEER_PORT: peerPort,
        VITE_PEER_PATH: "/",
        VITE_PEER_SECURE: "false",
      },
    },
  ],
});
