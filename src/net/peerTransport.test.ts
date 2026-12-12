// Only what comes before PeerJS: which ICE servers a Peer is made with, and
// when. The host and the phones both open their transport this way. The rest is
// tested in real browsers (e2e/transport.e2e.ts).

import { afterEach, beforeEach, expect, type Mock, mock, spyOn, test } from "bun:test";
import { hushErrors, flush, memoryStore } from "../testing";
import { STUN_ONLY } from "./iceServers";

/** What happened, in order. */
let events: string[];
let peers: { id: string; iceServers: RTCIceServer[] }[];

mock.module("peerjs", () => ({
  Peer: class {
    constructor(id: string, options: { config: { iceServers: RTCIceServer[] } }) {
      events.push("Peer");
      peers.push({ id, iceServers: options.config.iceServers });
    }
    on(event: string, listener: () => void) {
      if (event === "open") queueMicrotask(listener);
    }
    off() {}
    destroy() {}
    connect = () => ({ on() {}, off() {}, close() {} });
  },
}));
const { openPeerTransport } = await import("./peerTransport");
const { createRoom } = await import("../host/room");
const { PhoneSession } = await import("../play/session");

const relay = { urls: ["turn:turn.example.com:3478"], username: "user", credential: "pass" };
const savedUrl = process.env.VITE_ICE_URL;
let worker: Mock<typeof fetch>;
let answer: PromiseWithResolvers<Response>;
let restoreErrors: () => void;

beforeEach(() => {
  events = [];
  peers = [];
  answer = Promise.withResolvers();
  worker = spyOn(globalThis, "fetch").mockImplementation((async (url: string) => {
    events.push(`fetch ${url}`);
    return answer.promise;
  }) as never);
  spyOn(console, "info").mockImplementation(() => {});
  spyOn(console, "warn").mockImplementation(() => {});
  restoreErrors = hushErrors();
});
afterEach(() => {
  mock.restore();
  restoreErrors();
  if (savedUrl === undefined) delete process.env.VITE_ICE_URL;
  else process.env.VITE_ICE_URL = savedUrl;
});

const roles = {
  host: () => void createRoom({ open: openPeerTransport, store: memoryStore(), newCode: () => "ABCD" }),
  phone: () => void new PhoneSession({ open: openPeerTransport, code: "ABCD", player: { id: "p1", name: "Sam" }, onStatus: () => {} }),
};

test.each(["host", "phone"] as const)("the %s asks for the relay before opening a Peer", async (role) => {
  process.env.VITE_ICE_URL = "https://relay.example.com/";
  roles[role]();
  await flush();
  expect(events).toEqual(["fetch https://relay.example.com/"]);
  answer.resolve(Response.json({ iceServers: [relay] }));
  await flush();
  await Bun.sleep(0);
  expect(events).toEqual(["fetch https://relay.example.com/", "Peer"]);
  expect(peers[0]!.iceServers).toEqual([...STUN_ONLY, relay]);
});

test.each(["host", "phone"] as const)("the %s carries on with STUN only when the relay fails", async (role) => {
  process.env.VITE_ICE_URL = "https://relay.example.com/";
  answer.reject(new TypeError("Failed to fetch"));
  roles[role]();
  await flush();
  expect(peers).toMatchObject([{ iceServers: STUN_ONLY }]);
});

test.each(["host", "phone"] as const)("the %s uses STUN only when no address is set", async (role) => {
  process.env.VITE_ICE_URL = "";
  roles[role]();
  await flush();
  expect(worker).not.toHaveBeenCalled();
  expect(peers).toMatchObject([{ iceServers: STUN_ONLY }]);
});
