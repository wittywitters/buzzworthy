// The real PeerJS transport, between separate browser contexts, through the
// local PeerServer. These tests need no screen: they load the transport from
// the dev server and drive it from inside each page.
import type { Page } from "@playwright/test";
import type { Message } from "../src/net/protocol";
import type { Connection, Transport, TransportOptions } from "../src/net/transport";
import { expect, test } from "./fixtures";

declare global {
  interface Window {
    peer: Transport;
    /** Newest connection, whoever opened it. */
    link: Connection;
    /** Everything that happened, in order. */
    log: unknown[];
  }
}

/** Register a page with the broker. Returns the error code if it can't. */
function open(page: Page, options: TransportOptions): Promise<string> {
  return page.evaluate(async (options) => {
    const path = "/buzzworthy/src/net/peerTransport.ts";
    const { openPeerTransport } = (await import(path)) as typeof import("../src/net/peerTransport");
    try {
      window.peer = await openPeerTransport(options);
    } catch (error) {
      return (error as { code: string }).code;
    }
    window.log = [];
    window.peer.onBrokerChange((connected) => window.log.push(connected ? "broker back" : "broker lost"));
    window.peer.onConnection((connection) => {
      window.link = connection;
      connection.onMessage((data) => window.log.push(data));
      connection.onClose(() => window.log.push("closed"));
    });
    return "open";
  }, options);
}

/** Connect a page to another peer. Returns the error code if it can't. */
function connect(page: Page, remoteId: string): Promise<string> {
  return page.evaluate(async (remoteId) => {
    try {
      window.link = await window.peer.connect(remoteId);
    } catch (error) {
      return (error as { code: string }).code;
    }
    window.link.onMessage((data) => window.log.push(data));
    window.link.onClose(() => window.log.push("closed"));
    return "connected";
  }, remoteId);
}

const send = (page: Page, ...messages: Message[]) =>
  page.evaluate((messages) => messages.forEach((message) => window.link.send(message)), messages);

const log = (page: Page) => page.evaluate(() => window.log);

test("a message crosses between two browser contexts", async ({ newPlayer, uniqueId }) => {
  const hostId = uniqueId("host");
  const [host, phone] = await Promise.all([newPlayer("#/host"), newPlayer("#/play")]);
  expect(host.context()).not.toBe(phone.context());

  expect(await open(host, { id: hostId })).toBe("open");
  expect(await open(phone, { id: uniqueId("phone") })).toBe("open");
  expect(await connect(phone, hostId)).toBe("connected");

  const hello: Message = { v: 1, type: "hello", playerId: "p-1", name: "Sam 🐝" };
  await send(phone, hello);
  await expect.poll(() => log(host)).toEqual([hello]);

  const welcome: Message = { v: 1, type: "welcome", playerId: "p-1", name: "Sam 🐝", seat: 0, score: 0 };
  await send(host, welcome);
  await expect.poll(() => log(phone)).toEqual([welcome]);
});

test("uses the local broker, our ICE servers and an ordered channel", async ({ newPlayer, uniqueId }) => {
  const hostId = uniqueId("host");
  const [host, phone] = await Promise.all([newPlayer(), newPlayer()]);
  const sockets: string[] = [];
  phone.on("websocket", (socket) => sockets.push(new URL(socket.url()).host));
  await phone.evaluate(() => {
    const Real = RTCPeerConnection;
    const asked: unknown[] = ((window as unknown as { asked: unknown[] }).asked = []);
    window.RTCPeerConnection = class extends Real {
      constructor(config?: RTCConfiguration) {
        super(config);
        asked.push(config?.iceServers?.flatMap((server) => server.urls));
      }
      override createDataChannel(label: string, options?: RTCDataChannelInit): RTCDataChannel {
        const channel = super.createDataChannel(label, options);
        asked.push({ ordered: channel.ordered, maxRetransmits: channel.maxRetransmits });
        return channel;
      }
    };
  });

  await open(host, { id: hostId });
  await open(phone, {});
  expect(await connect(phone, hostId)).toBe("connected");
  const asked = await phone.evaluate(() => (window as unknown as { asked: unknown[] }).asked);
  expect(asked.slice(-2)).toEqual([
    ["stun:stun.l.google.com:19302", "turn:eu-0.turn.peerjs.com:3478", "turn:us-0.turn.peerjs.com:3478"],
    { ordered: true, maxRetransmits: null },
  ]);
  expect(sockets).toEqual([`127.0.0.1:${process.env.E2E_PEER_PORT}`]);

  const burst = Array.from({ length: 200 }, (_, amount): Message => ({ v: 1, type: "wager", clueId: "final", amount }));
  await send(phone, ...burst);
  await expect.poll(() => log(host)).toEqual(burst);
});

test("a last message arrives before the connection closes", async ({ newPlayer, uniqueId }) => {
  const hostId = uniqueId("host");
  const [host, phone] = await Promise.all([newPlayer(), newPlayer()]);
  await open(host, { id: hostId });
  await open(phone, {});
  expect(await connect(phone, hostId)).toBe("connected");
  // The host's end can open a moment after the phone's.
  await host.waitForFunction(() => window.link !== undefined);

  await host.evaluate(() => {
    window.link.send({ v: 1, type: "kicked" });
    window.link.close();
  });
  await expect.poll(() => log(phone)).toEqual([{ v: 1, type: "kicked" }, "closed"]);
  expect(await log(host)).toEqual(["closed"]);
});

test("a channel that opens twice is one connection", async ({ newPlayer, uniqueId }) => {
  const hostId = uniqueId("host");
  const [host, phone] = await Promise.all([newPlayer(), newPlayer()]);
  // Chromium does this now and then, to the side that was called.
  await host.evaluate(() => {
    window.RTCPeerConnection = class extends RTCPeerConnection {
      constructor(config?: RTCConfiguration) {
        super(config);
        this.addEventListener("datachannel", ({ channel }) => {
          channel.addEventListener("open", () => channel.dispatchEvent(new Event("open")), { once: true });
        });
      }
    };
  });
  await open(host, { id: hostId });
  await host.evaluate(() => void window.peer.onConnection(() => window.log.push("connection")));
  await open(phone, {});
  expect(await connect(phone, hostId)).toBe("connected");
  await send(phone, { v: 1, type: "ping" });
  await expect.poll(() => log(host)).toContainEqual({ v: 1, type: "ping" });
  expect((await log(host)).filter((entry) => entry === "connection")).toHaveLength(1);
});

test("says when an ID is taken or a peer is missing", async ({ newPlayer, uniqueId }) => {
  const hostId = uniqueId("host");
  const [host, phone] = await Promise.all([newPlayer(), newPlayer()]);
  await open(host, { id: hostId, token: "secret" });
  expect(await open(phone, { id: hostId })).toBe("id-taken");
  expect(await open(phone, {})).toBe("open");
  expect(await connect(phone, uniqueId("nobody"))).toBe("peer-not-found");
  expect(await connect(phone, hostId)).toBe("connected");
});

test("refuses callers that don't use ordered JSON", async ({ newPlayer, uniqueId }) => {
  const hostId = uniqueId("host");
  const [host, stranger] = await Promise.all([newPlayer(), newPlayer()]);
  await open(host, { id: hostId });

  /** Calls the host with PeerJS itself, and whatever options we like. */
  const call = (options: { reliable?: boolean; serialization?: string }) =>
    stranger.evaluate(
      async ({ hostId, port, options }) => {
        const path = "/buzzworthy/@id/peerjs";
        const { Peer } = (await import(path)) as typeof import("peerjs");
        const peer = new Peer(`stranger-${Math.random().toString(36).slice(2)}`, { host: "127.0.0.1", port, secure: false });
        await new Promise<void>((resolve) => peer.on("open", () => resolve()));
        const connection = peer.connect(hostId, options);
        const result = await new Promise<string>((resolve) => {
          connection.on("open", () => resolve("let in"));
          setTimeout(() => resolve("refused"), 2_000);
        });
        peer.destroy();
        return result;
      },
      { hostId, port: Number(process.env.E2E_PEER_PORT), options },
    );

  expect(await call({})).toBe("refused");
  expect(await call({ reliable: true })).toBe("refused");
  expect(await call({ serialization: "json" })).toBe("refused");
  expect(await host.evaluate(() => window.link === undefined)).toBe(true);
  expect(await call({ reliable: true, serialization: "json" })).toBe("let in");
});

test("losing the broker keeps the game going, and reconnect lets new phones in", async ({ newPlayer, uniqueId }) => {
  const hostId = uniqueId("host");
  const [host, phone, latecomer] = await Promise.all([newPlayer(), newPlayer(), newPlayer()]);
  let brokerUp = true;
  let hangUp = () => {};
  await host.routeWebSocket(/\/peerjs\?/, (socket) => {
    if (!brokerUp) return void socket.close();
    socket.connectToServer();
    hangUp = () => void socket.close();
  });
  await open(host, { id: hostId });
  await open(phone, {});
  await open(latecomer, {});
  await connect(phone, hostId);

  brokerUp = false;
  hangUp();
  await expect.poll(() => log(host)).toEqual(["broker lost"]);
  expect(await connect(latecomer, hostId)).toBe("peer-not-found");
  await send(phone, { v: 1, type: "ping" });
  await expect.poll(() => log(host)).toEqual(["broker lost", { v: 1, type: "ping" }]);

  const reconnect = () =>
    host.evaluate(() =>
      window.peer.reconnect().then(
        () => "back",
        (error: { code: string }) => error.code,
      ),
    );
  expect(await reconnect()).toBe("broker-unreachable");
  brokerUp = true;
  expect(await reconnect()).toBe("back");
  expect(await log(host)).toEqual(["broker lost", { v: 1, type: "ping" }, "broker back"]);
  expect(await connect(latecomer, hostId)).toBe("connected");
});

test("a host can take its ID back with its token while the old session lingers", async ({ newPlayer, uniqueId }) => {
  const options = { id: uniqueId("host"), token: "secret", openTimeoutMs: 1_000 };
  const [before, after] = await Promise.all([newPlayer(), newPlayer()]);
  await open(before, options);
  // The broker accepts the token but never says so. Giving up frees the ID for the next try.
  expect(await open(after, options)).toBe("broker-unreachable");
  expect(await open(after, options)).toBe("open");
});
