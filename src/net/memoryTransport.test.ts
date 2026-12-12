import { afterEach, describe, expect, jest, test } from "bun:test";
import { MemoryNetwork } from "./memoryTransport";
import type { Connection, TransportErrorCode } from "./transport";

/** Let everything already sent arrive. */
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

const rejectsWith = (promise: Promise<unknown>, code: TransportErrorCode) =>
  expect(promise).rejects.toMatchObject({ name: "TransportError", code });

/** A host and one phone, connected. `fromPhone` and `fromHost` fill up as messages arrive. */
async function pair() {
  const network = new MemoryNetwork();
  const host = await network.open({ id: "host", token: "secret" });
  const phone = await network.open();
  const arrived: Connection[] = [];
  host.onConnection((connection) => arrived.push(connection));
  const toHost = await phone.connect("host");
  const toPhone = arrived[0]!;
  const fromPhone: unknown[] = [];
  const fromHost: unknown[] = [];
  toPhone.onMessage((data) => fromPhone.push(data));
  toHost.onMessage((data) => fromHost.push(data));
  return { network, host, phone, toHost, toPhone, fromPhone, fromHost };
}

describe("MemoryNetwork", () => {
  test("carries messages both ways, in order, as copies", async () => {
    const { phone, toHost, toPhone, fromPhone, fromHost } = await pair();
    expect(toPhone.remoteId).toBe(phone.id);
    expect(toHost.remoteId).toBe("host");

    const hello = { v: 1, type: "hello", playerId: "p", name: "Sam" } as const;
    toHost.send(hello);
    toHost.send({ v: 1, type: "ping" });
    toPhone.send({ v: 1, type: "pong" });
    expect(fromPhone).toEqual([]);
    await flush();
    expect(fromPhone).toEqual([hello, { v: 1, type: "ping" }]);
    expect(fromPhone[0]).not.toBe(hello);
    expect(fromHost).toEqual([{ v: 1, type: "pong" }]);
  });

  test("connections and messages that come before anyone listens are kept", async () => {
    const network = new MemoryNetwork();
    const host = await network.open({ id: "host" });
    const phone = await network.open();
    (await phone.connect("host")).send({ v: 1, type: "ping" });
    await flush();
    const seen: unknown[] = [];
    host.onConnection((connection) => connection.onMessage((data) => seen.push(data)));
    expect(seen).toEqual([{ v: 1, type: "ping" }]);
  });

  test("closing one end closes the other, after its last message", async () => {
    const { toHost, toPhone, fromHost, fromPhone } = await pair();
    const closed: string[] = [];
    toHost.onClose(() => closed.push(`phone, having read ${fromHost.length}`));
    toPhone.onClose(() => closed.push("host"));
    toPhone.send({ v: 1, type: "kicked" });
    toPhone.close();
    toPhone.close();
    expect(toPhone.open).toBe(false);
    await flush();
    expect(closed).toEqual(["host", "phone, having read 1"]);
    expect(toHost.open).toBe(false);

    toHost.send({ v: 1, type: "ping" });
    await flush();
    expect(fromPhone).toEqual([]);

    toHost.onClose(() => closed.push("late"));
    await flush();
    expect(closed).toHaveLength(3);
  });

  test("listeners can be removed", async () => {
    const { toHost, toPhone } = await pair();
    const seen: unknown[] = [];
    toPhone.onMessage((data) => seen.push(data))();
    toPhone.onClose(() => seen.push("closed"))();
    toHost.send({ v: 1, type: "ping" });
    toHost.close();
    await flush();
    expect(seen).toEqual([]);
  });

  test("an ID is held until its transport closes", async () => {
    const network = new MemoryNetwork();
    const first = await network.open({ id: "host", token: "secret" });
    await rejectsWith(network.open({ id: "host", token: "other" }), "id-taken");
    await rejectsWith(network.open({ id: "host" }), "id-taken");
    first.close();
    await network.open({ id: "host" });
  });

  // The same as "a host can take its ID back" in e2e/transport.e2e.ts.
  test("taking an ID back with its token works on the second try", async () => {
    const network = new MemoryNetwork();
    const options = { id: "host", token: "secret", openTimeoutMs: 5 };
    const before = await network.open(options);
    await rejectsWith(network.open(options), "broker-unreachable");
    await network.open(options);
    before.close();
    await rejectsWith(network.open({ id: "host" }), "id-taken");
  });

  test("a missing peer, and a closed transport", async () => {
    const { phone, host, toHost } = await pair();
    await rejectsWith(phone.connect("nobody"), "peer-not-found");
    host.close();
    await flush();
    expect(toHost.open).toBe(false);
    await rejectsWith(phone.connect("host"), "peer-not-found");
    await rejectsWith(host.connect(phone.id), "closed");
    await rejectsWith(host.reconnect(), "closed");
  });

  test("losing the broker stops new connections but not open ones", async () => {
    const { network, host, phone, toHost, fromPhone } = await pair();
    const changes: boolean[] = [];
    host.onBrokerChange((connected) => changes.push(connected));
    network.setBroker(false);
    expect(host.brokerConnected).toBe(false);
    await rejectsWith(phone.connect("host"), "broker-unreachable");
    await rejectsWith(network.open(), "broker-unreachable");
    await rejectsWith(host.reconnect(), "broker-unreachable");

    toHost.send({ v: 1, type: "ping" });
    await flush();
    expect(fromPhone).toHaveLength(1);

    network.setBroker(true);
    expect(host.brokerConnected).toBe(false);
    await host.reconnect();
    await phone.reconnect();
    expect(changes).toEqual([false, true]);
    expect((await phone.connect("host")).open).toBe(true);
  });
});

describe("a silent peer", () => {
  afterEach(() => void jest.useRealTimers());

  test("looks open but hears and says nothing", async () => {
    const { network, phone, toHost, toPhone, fromPhone, fromHost } = await pair();
    network.setSilent(phone.id, true);
    toHost.send({ v: 1, type: "ping" });
    toPhone.send({ v: 1, type: "ping" });
    await flush();
    expect(toHost.open && toPhone.open).toBe(true);
    expect([...fromPhone, ...fromHost]).toEqual([]);

    network.setSilent(phone.id, false);
    toHost.send({ v: 1, type: "ping" });
    await flush();
    expect(fromPhone).toHaveLength(1);
  });

  test("can't be connected to: that times out", async () => {
    jest.useFakeTimers();
    const network = new MemoryNetwork();
    await network.open({ id: "host" });
    const phone = await network.open();
    network.setSilent("host", true);
    let code: unknown;
    phone.connect("host").catch((error) => (code = error.code));
    await flush();
    jest.advanceTimersByTime(11_999);
    await flush();
    expect(code).toBeUndefined();
    jest.advanceTimersByTime(1);
    await flush();
    expect(code).toBe("peer-unreachable");
  });
});
