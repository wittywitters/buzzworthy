// The relay helper with the site, in real browsers: the real Worker code, with
// Cloudflare faked. Nothing here reaches Cloudflare.
import type { Page } from "@playwright/test";
import worker from "../worker/relay.js";
import { createRoom, expect, join, test } from "./fixtures";

/** Port 9 answers nobody, so these only show up as settings. The phones connect directly. */
const iceServers = [
  { urls: ["stun:127.0.0.1:9"] },
  { urls: ["turn:127.0.0.1:9?transport=udp", "turns:127.0.0.1:9?transport=tcp"], username: "e2e-user", credential: "e2e-pass" },
];

const CLOUDFLARE = "https://rtc.live.cloudflare.com/";
const realFetch = globalThis.fetch;
/** The status the faked Cloudflare replies with. */
let cloudflareStatus = 201;
let helper: ReturnType<typeof Bun.serve>;

test.beforeAll(() => {
  globalThis.fetch = (async (input: string, options?: RequestInit) =>
    String(input).startsWith(CLOUDFLARE) ? Response.json({ iceServers }, { status: cloudflareStatus }) : realFetch(input, options)) as typeof fetch;
  const secrets = { TURN_KEY_ID: "e2e-key-id", TURN_KEY_API_TOKEN: "e2e-token" };
  helper = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: (request) => worker.fetch(request, secrets) });
});
test.afterAll(async () => {
  globalThis.fetch = realFetch;
  await helper.stop(true);
});

/**
 * Load a page as if the site had been built with this VITE_ICE_URL. Returns
 * the TURN addresses each of its connections was given.
 */
async function useRelay(page: Page, url: string): Promise<() => Promise<string[][]>> {
  await page.route("**/src/net/peerTransport.ts", async (route) => {
    const response = await route.fetch();
    const code = await response.text();
    expect(code).toContain("import.meta.env.VITE_ICE_URL");
    await route.fulfill({ response, body: code.replace("import.meta.env.VITE_ICE_URL", JSON.stringify(url)) });
  });
  await page.addInitScript(() => {
    const given: string[][] = ((window as unknown as { given: string[][] }).given = []);
    window.RTCPeerConnection = class extends RTCPeerConnection {
      // Not in the constructor: PeerJS makes one or two it never connects, to see what the browser can do.
      override setLocalDescription(description?: RTCLocalSessionDescriptionInit): Promise<void> {
        given.push((this.getConfiguration().iceServers ?? []).flatMap((server) => server.urls).filter((url) => url.startsWith("turn")));
        return super.setLocalDescription(description);
      }
    };
  });
  await page.reload();
  return () => page.evaluate(() => (window as unknown as { given: string[][] }).given);
}

for (const [name, status, expected] of [
  ["host and phone both get the relay", 201, [["turn:127.0.0.1:9?transport=udp", "turns:127.0.0.1:9?transport=tcp"]]],
  ["a phone still joins when the relay helper fails", 500, [[]]],
] as const) {
  test(name, async ({ newPlayer, newPhone }) => {
    cloudflareStatus = status;
    const host = await newPlayer("#/host");
    const hostRelays = await useRelay(host, helper.url.href);
    const hostAsked = host.waitForResponse(helper.url.href);
    const code = await createRoom(host);
    expect((await hostAsked).status()).toBe(status === 201 ? 200 : 502);

    const phone = await newPhone(`#/play?room=${code}`);
    const phoneRelays = await useRelay(phone, helper.url.href);
    await join(phone, "Sam");
    await expect(phone.getByRole("heading", { name: "You're in" })).toBeVisible();
    await expect(host.locator(".player-name")).toHaveText(["Sam"]);
    expect(await hostRelays()).toEqual(expected);
    expect(await phoneRelays()).toEqual(expected);
  });
}
