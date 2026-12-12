import { afterEach, beforeEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import worker from "./relay.js";

const SITE = "https://wittywitters.github.io";
const env = { TURN_KEY_ID: "key-id-123", TURN_KEY_API_TOKEN: "token-456" };
const iceServers = [
  { urls: ["stun:stun.example.com:3478"] },
  { urls: ["turn:turn.example.com:3478?transport=udp"], username: "user", credential: "pass" },
];

/** Cloudflare, faked. Nothing here reaches the internet. */
let cloudflare: Mock<typeof fetch>;
let logs: Mock<typeof console.error>;

beforeEach(() => {
  cloudflare = spyOn(globalThis, "fetch").mockImplementation((async () => Response.json({ iceServers }, { status: 201 })) as never);
  logs = spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cloudflare.mockRestore();
  logs.mockRestore();
});

/** Only what the Worker reads: the test DOM's own Request drops the Origin header, as a browser would. */
const ask = (origin: string | null, { method = "GET", secrets = env as Parameters<typeof worker.fetch>[1] } = {}) =>
  worker.fetch({ method, headers: new Headers(origin === null ? {} : { Origin: origin }) } as Request, secrets);

test("gives the site ICE servers that last 8 hours", async () => {
  const response = await ask(SITE);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ iceServers });
  expect(response.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(response.headers.get("Vary")).toBe("Origin");

  expect(cloudflare).toHaveBeenCalledTimes(1);
  const [url, options] = cloudflare.mock.calls[0]!;
  expect(url).toBe("https://rtc.live.cloudflare.com/v1/turn/keys/key-id-123/credentials/generate-ice-servers");
  expect(options).toMatchObject({ method: "POST", headers: { Authorization: "Bearer token-456" } });
  const { ttl } = JSON.parse(String(options!.body)) as { ttl: number };
  expect(ttl).toBe(8 * 3600);
  expect(ttl).toBeLessThanOrEqual(12 * 3600);
});

test("spaces pasted around the secrets don't matter", async () => {
  await ask(SITE, { secrets: { TURN_KEY_ID: " key-id-123\n", TURN_KEY_API_TOKEN: "token-456 " } });
  const [url, options] = cloudflare.mock.calls[0]!;
  expect(url).toContain("/keys/key-id-123/");
  expect(options).toMatchObject({ headers: { Authorization: "Bearer token-456" } });
});

describe("who it answers", () => {
  test.each(["http://localhost:5173", "http://127.0.0.1:47210", "http://localhost"])("a developer's computer: %s", async (origin) => {
    const response = await ask(origin);
    expect(response.status).toBe(200);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(origin);
  });

  test.each([
    [null],
    ["null"],
    ["https://example.com"],
    ["http://wittywitters.github.io"],
    ["https://wittywitters.github.io.example.com"],
    ["https://other.github.io"],
    ["http://localhost.example.com"],
    ["http://localhost:5173.example.com"],
  ])("nobody else: %p", async (origin) => {
    for (const method of ["GET", "OPTIONS", "POST"]) {
      const response = await ask(origin, { method });
      expect(response.status).toBe(403);
      expect(response.headers.get("Access-Control-Allow-Origin")).toBeNull();
    }
    expect(cloudflare).not.toHaveBeenCalled();
  });

  test("only GET makes a password", async () => {
    expect((await ask(SITE, { method: "OPTIONS" })).status).toBe(204);
    expect((await ask(SITE, { method: "POST" })).status).toBe(405);
    expect(cloudflare).not.toHaveBeenCalled();
  });
});

describe("when there's no password to give", () => {
  test.each([[{}], [{ TURN_KEY_ID: "key-id-123" }], [{ TURN_KEY_ID: " ", TURN_KEY_API_TOKEN: "token-456" }]])("secrets missing: %j", async (secrets) => {
    expect((await ask(SITE, { secrets })).status).toBe(500);
    expect(cloudflare).not.toHaveBeenCalled();
  });

  // Each of these repeats the key, as a careless server or error could.
  const leak = `${env.TURN_KEY_ID} ${env.TURN_KEY_API_TOKEN}`;
  test.each<[string, () => Promise<Response>]>([
    ["it refuses the key", async () => new Response(leak, { status: 401 })],
    ["it can't be reached", () => Promise.reject(new Error(leak))],
    ["its reply isn't JSON", async () => new Response(leak, { status: 201 })],
    ["its reply is null", async () => new Response("null", { status: 201 })],
    ["its reply has no servers", async () => Response.json({ leak, iceServers: [] }, { status: 201 })],
  ])("%s, and the key stays out of the reply and the log", async (_, answer) => {
    cloudflare.mockImplementation(answer as never);
    const response = await ask(SITE);
    expect(response.status).toBe(502);
    expect(response.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
    expect(logs).toHaveBeenCalledTimes(1);
    const seen = (await response.text()) + JSON.stringify([...response.headers]) + JSON.stringify(logs.mock.calls);
    expect(seen).not.toContain(env.TURN_KEY_ID);
    expect(seen).not.toContain(env.TURN_KEY_API_TOKEN);
  });
});
