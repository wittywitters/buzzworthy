import { afterEach, beforeEach, describe, expect, jest, type Mock, spyOn, test } from "bun:test";
import { flush } from "../testing";
import { ICE_TIMEOUT_MS, loadIceServers, parseIceServers, STUN_ONLY } from "./iceServers";

const RELAY = "https://relay.example.com/";
const stun = { urls: ["stun:stun.example.com:3478", "stun:stun.example.com:443"] };
const turn = {
  urls: ["turn:turn.example.com:3478?transport=udp", "turn:turn.example.com:80?transport=tcp", "turns:turn.example.com:443?transport=tcp"],
  username: "user",
  credential: "pass",
};

/** The Worker, faked. Nothing here reaches the internet. */
let worker: Mock<typeof fetch>;
let warnings: Mock<typeof console.warn>;
let infos: Mock<typeof console.info>;

const answers = (answer: (url: string, options: RequestInit) => Promise<Response>) => worker.mockImplementation(answer as never);

beforeEach(() => {
  worker = spyOn(globalThis, "fetch");
  answers(async () => Response.json({ iceServers: [stun, turn] }));
  warnings = spyOn(console, "warn").mockImplementation(() => {});
  infos = spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  worker.mockRestore();
  warnings.mockRestore();
  infos.mockRestore();
  jest.useRealTimers();
});

describe("loadIceServers", () => {
  test("adds the relay to STUN", async () => {
    expect(await loadIceServers(` ${RELAY} `)).toEqual([...STUN_ONLY, stun, turn]);
    expect(worker.mock.calls[0]![0]).toBe(RELAY);
    expect(warnings).not.toHaveBeenCalled();
    // The password stays out of the console.
    expect(infos.mock.calls).toEqual([["Relay ready"]]);
  });

  test.each([[undefined], [""], ["  "]])("asks nobody when the address is %p", async (url) => {
    expect(await loadIceServers(url)).toEqual([...STUN_ONLY]);
    expect(worker).not.toHaveBeenCalled();
    expect(warnings).not.toHaveBeenCalled();
  });

  test.each<[string, () => Promise<Response>]>([
    ["it can't be reached", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["it refuses", async () => Response.json({ iceServers: [turn] }, { status: 403 })],
    ["it's broken", async () => Response.json({ error: "no key" }, { status: 502 })],
    ["it answers with a web page", async () => new Response("<!doctype html>")],
    ["it answers with other JSON", async () => Response.json({ iceServers: [{ urls: "https://example.com" }] })],
  ])("STUN only when %s", async (_, answer) => {
    answers(answer);
    expect(await loadIceServers(RELAY)).toEqual([...STUN_ONLY]);
    expect(warnings).toHaveBeenCalledTimes(1);
  });

  test.each<[string, () => Promise<Response>]>([
    ["it doesn't answer", () => new Promise(() => {})],
    ["it stops halfway through its answer", async () => ({ ok: true, json: () => new Promise(() => {}) }) as unknown as Response],
  ])("STUN only when %s for 3 seconds", async (_, answer) => {
    jest.useFakeTimers();
    let signal: AbortSignal | null | undefined;
    answers((_url, options) => {
      signal = options.signal;
      return answer();
    });
    let result: RTCIceServer[] | undefined;
    void loadIceServers(RELAY).then((servers) => (result = servers));
    await flush();
    expect(ICE_TIMEOUT_MS).toBe(3_000);
    jest.advanceTimersByTime(2_999);
    await flush();
    expect(result).toBeUndefined();
    jest.advanceTimersByTime(1);
    await flush();
    expect(result).toEqual([...STUN_ONLY]);
    expect(signal!.aborted).toBe(true);
  });
});

describe("parseIceServers", () => {
  test("keeps only what RTCPeerConnection needs", () => {
    const reply = { iceServers: [{ ...turn, urls: "turn:turn.example.com", note: "hi" }, { ...stun, username: 7 }], extra: 1 };
    expect(parseIceServers(reply)).toEqual([{ ...turn, urls: ["turn:turn.example.com"] }, stun]);
  });

  test("takes the reply Cloudflare's docs show, whole", () => {
    // developers.cloudflare.com/realtime/turn/generate-credentials, read 2026-12-12.
    const iceServers = [
      { urls: ["stun:stun.cloudflare.com:3478", "stun:stun.cloudflare.com:443"] },
      {
        urls: [
          "turn:turn.cloudflare.com:3478?transport=udp",
          "turn:turn.cloudflare.com:3478?transport=tcp",
          "turns:turn.cloudflare.com:5349?transport=tcp",
          "turn:turn.cloudflare.com:443?transport=udp",
          "turn:turn.cloudflare.com:80?transport=tcp",
          "turns:turn.cloudflare.com:443?transport=tcp",
        ],
        username: "user",
        credential: "pass",
      },
    ];
    expect(parseIceServers({ iceServers })).toEqual(iceServers);
  });

  test.each([
    [null],
    ["turn:turn.example.com"],
    [[turn]],
    [{}],
    [{ iceServers: turn }],
    [{ iceServers: [] }],
    [{ iceServers: [turn, null] }],
    [{ iceServers: [{}] }],
    [{ iceServers: [{ ...turn, urls: [] }] }],
    [{ iceServers: [{ ...turn, urls: [7] }] }],
    [{ iceServers: [{ ...turn, username: undefined }] }],
    [{ iceServers: [{ ...turn, credential: "" }] }],
    ...["http://example.com", "turn:", "turn:a b", "turn:x:0", "turn:x:70000", "turn:x?transport=sctp", "stun:x?transport=udp"].map(
      (url) => [{ iceServers: [stun, { ...turn, urls: [url] }] }] as const,
    ),
  ])("refuses %j", (reply) => {
    expect(parseIceServers(reply)).toBeNull();
  });
});
