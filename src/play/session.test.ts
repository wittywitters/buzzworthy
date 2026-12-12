import { afterEach, beforeEach, describe, expect, jest, test } from "bun:test";
import { createRoom } from "../host/room";
import { MemoryNetwork } from "../net/memoryTransport";
import { hostPeerId } from "../net/roomCode";
import { CONNECT_TIMEOUT_MS } from "../net/transport";
import { flush, hushErrors, memoryStore } from "../testing";
import { loadPlayer, savePlayer } from "./player";
import { PhoneSession, type SessionStatus } from "./session";

let restoreErrors: () => void;
beforeEach(() => {
  restoreErrors = hushErrors();
});
afterEach(() => {
  restoreErrors();
  jest.useRealTimers();
});

const hostRoom = (network: MemoryNetwork) => createRoom({ open: network.open, store: memoryStore(), newCode: () => "ABCD" });

function join(network: MemoryNetwork, name = "Sam", id = "p1") {
  const statuses: SessionStatus[] = [];
  const session = new PhoneSession({ open: network.open, code: "ABCD", player: { id, name }, onStatus: (status) => statuses.push(status) });
  return { session, statuses };
}

describe("PhoneSession", () => {
  test("joins, with the name the host gave", async () => {
    const network = new MemoryNetwork();
    await hostRoom(network);
    const [first, second] = [join(network), join(network, "Sam", "p2")];
    await flush();
    expect(first.statuses).toEqual([{ is: "joined", name: "Sam", seat: 0, score: 0 }]);
    expect(second.statuses).toEqual([{ is: "joined", name: "Sam 2", seat: 1, score: 0 }]);
  });

  test("no such room, no broker", async () => {
    const network = new MemoryNetwork();
    const lost = join(network);
    await flush();
    expect(lost.statuses).toEqual([{ is: "ended", why: "peer-not-found" }]);

    network.setBroker(false);
    const offline = join(network);
    await flush();
    expect(offline.statuses).toEqual([{ is: "ended", why: "broker-unreachable" }]);
  });

  test("a host that can't be reached ends it after 12 seconds", async () => {
    jest.useFakeTimers();
    const network = new MemoryNetwork();
    await hostRoom(network);
    network.setSilent(hostPeerId("ABCD"), true);
    const { statuses } = join(network);
    await flush();
    jest.advanceTimersByTime(11_999);
    await flush();
    expect(statuses).toEqual([]);
    jest.advanceTimersByTime(1);
    await flush();
    expect(statuses).toEqual([{ is: "ended", why: "peer-unreachable" }]);
  });

  test("so does a host that connects but never answers the hello", async () => {
    jest.useFakeTimers();
    const network = new MemoryNetwork();
    await network.open({ id: hostPeerId("ABCD") });
    const { statuses } = join(network);
    await flush();
    jest.advanceTimersByTime(CONNECT_TIMEOUT_MS);
    expect(statuses).toEqual([{ is: "ended", why: "peer-unreachable" }]);
  });

  test("being removed and losing the host are told apart", async () => {
    const network = new MemoryNetwork();
    const room = await hostRoom(network);
    const [kicked, left] = [join(network), join(network, "Ana", "p2")];
    await flush();
    room.kick("p1");
    await flush();
    room.close();
    await flush();
    expect(kicked.statuses.slice(1)).toEqual([{ is: "ended", why: "kicked" }]);
    expect(left.statuses.slice(1)).toEqual([{ is: "ended", why: "lost" }]);
  });

  test("a full room", async () => {
    const network = new MemoryNetwork();
    await hostRoom(network);
    for (let i = 0; i < 12; i++) join(network, `Player ${i}`, `id${i}`);
    await flush();
    const { statuses } = join(network);
    await flush();
    expect(statuses).toEqual([{ is: "ended", why: "full" }]);
  });

  test("leaving hangs up and says nothing more, even halfway through joining", async () => {
    const network = new MemoryNetwork();
    const room = await hostRoom(network);
    const [early, late] = [join(network), join(network, "Ana", "p2")];
    early.session.leave();
    await flush();
    late.session.leave();
    await flush();
    expect(early.statuses).toEqual([]);
    expect(late.statuses).toHaveLength(1);
    expect(room.players).toMatchObject([{ name: "Ana", connected: false }]);
    expect(network.peers.size).toBe(1);
  });

  test("a bug isn't reported as a network problem", async () => {
    const statuses: SessionStatus[] = [];
    const open = () => Promise.reject(new TypeError("oops"));
    new PhoneSession({ open, code: "ABCD", player: { id: "p1", name: "Sam" }, onStatus: (status) => statuses.push(status) });
    await flush();
    expect(statuses).toEqual([{ is: "ended", why: "unknown" }]);
  });
});

describe("the saved player", () => {
  const someId = expect.stringMatching(/^[0-9a-f]{32}$/);

  test("keeps the same ID once saved", () => {
    const store = memoryStore();
    const player = loadPlayer(store);
    expect(player).toEqual({ id: someId, name: "" });
    savePlayer(store, { ...player, name: "Sam" });
    expect(loadPlayer(store)).toEqual({ id: player.id, name: "Sam" });
  });

  test.each([[null], ["x"], [[]], [{ id: 7, name: 7 }], [{ id: "", name: "x".repeat(17) }]])("damaged: %j", (saved) => {
    const store = memoryStore();
    store.setJson("player", saved);
    expect(loadPlayer(store)).toEqual({ id: someId, name: "" });
  });
});
