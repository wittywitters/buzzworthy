import { afterEach, describe, expect, jest, test } from "bun:test";
import { TEST_CLUE, TEST_CLUE_ID } from "../game/testClue";
import { MemoryNetwork } from "../net/memoryTransport";
import type { Message, State } from "../net/protocol";
import { hostPeerId } from "../net/roomCode";
import type { TransportOptions } from "../net/transport";
import { flush, memoryStore } from "../testing";
import { createRoom, type HostRoom, ROOM_KEY } from "./room";

/** Gives out these codes in turn. */
const codes = (...list: string[]) => () => list.shift() ?? "ZZZZ";

async function setUp() {
  const network = new MemoryNetwork();
  const room = await createRoom({ open: network.open, store: memoryStore(), newCode: codes("ABCD") });
  /** A bare connection to the host, and everything that comes back on it. */
  const call = async () => {
    const transport = await network.open();
    const connection = await transport.connect(hostPeerId("ABCD"));
    const log: unknown[] = [];
    connection.onMessage((data) => log.push(data));
    connection.onClose(() => log.push("closed"));
    const send = async (message: unknown) => {
      connection.send(message as Message);
      await flush();
    };
    return { connection, log, send, hello: (playerId: string, name: string) => send({ v: 1, type: "hello", playerId, name }) };
  };
  return { network, room, call };
}

const lobbyState = { v: 1, type: "state", seq: 0, phase: "lobby", buzzersOpen: false, yourScore: 0 };

const names = (room: HostRoom) => room.players.map((player) => player.name);

describe("creating a room", () => {
  test("registers the host ID with a token, and saves both", async () => {
    const network = new MemoryNetwork();
    const store = memoryStore();
    const asked: (TransportOptions | undefined)[] = [];
    const open = (options?: TransportOptions) => {
      asked.push(options);
      return network.open(options);
    };
    const room = await createRoom({ open, store });
    expect(room.code).toMatch(/^[A-HJKMNP-Z]{4}$/);
    expect(asked).toEqual([{ id: `buzzworthy-v1-${room.code}`, token: expect.stringMatching(/^[0-9a-f]{32}$/) }]);
    expect(store.getJson(ROOM_KEY)).toEqual({ code: room.code, token: asked[0]!.token });
  });

  test("a taken code is swapped for a new one, and only the new one is saved", async () => {
    const network = new MemoryNetwork();
    await network.open({ id: hostPeerId("AAAA") });
    await network.open({ id: hostPeerId("BBBB") });
    const store = memoryStore();
    const room = await createRoom({ open: network.open, store, newCode: codes("AAAA", "BBBB", "CCCC") });
    expect(room.code).toBe("CCCC");
    expect(store.getJson(ROOM_KEY)).toMatchObject({ code: "CCCC" });
  });

  test("gives up if every code is taken", async () => {
    const network = new MemoryNetwork();
    await network.open({ id: hostPeerId("AAAA") });
    const store = memoryStore();
    await expect(createRoom({ open: network.open, store, newCode: () => "AAAA" })).rejects.toMatchObject({ code: "id-taken" });
    expect(store.getJson(ROOM_KEY)).toBeNull();
  });

  test("doesn't try other codes when the broker is down", async () => {
    const network = new MemoryNetwork();
    network.setBroker(false);
    const newCode = jest.fn(() => "AAAA");
    await expect(createRoom({ open: network.open, store: memoryStore(), newCode })).rejects.toMatchObject({ code: "broker-unreachable" });
    expect(newCode).toHaveBeenCalledTimes(1);
  });
});

describe("joining", () => {
  test("a hello gets a seat and a welcome with the name in use", async () => {
    const { room, call } = await setUp();
    const onChange = jest.fn();
    room.onChange = onChange;
    const [sam, sam2] = [await call(), await call()];
    await sam.hello("p1", "Sam");
    await sam2.hello("p2", " Sam ");
    expect(sam.log).toEqual([{ v: 1, type: "welcome", playerId: "p1", name: "Sam", seat: 0, score: 0 }, lobbyState]);
    expect(sam2.log).toEqual([{ v: 1, type: "welcome", playerId: "p2", name: "Sam 2", seat: 1, score: 0 }, lobbyState]);
    expect(names(room)).toEqual(["Sam", "Sam 2"]);
    expect(onChange).toHaveBeenCalledTimes(2);
  });

  test("junk, early game messages and bad names are ignored", async () => {
    const { room, call } = await setUp();
    const phone = await call();
    for (const junk of ["hi", null, { v: 1, type: "buzz", clueId: "final" }, { v: 2, type: "hello", playerId: "p", name: "Sam" }]) {
      await phone.send(junk);
    }
    await phone.hello("p1", "x".repeat(17));
    await phone.hello("p1", "  ");
    expect(phone.log).toEqual([]);
    expect(room.players).toEqual([]);
    await phone.hello("p1", "Sam");
    expect(names(room)).toEqual(["Sam"]);
  });

  test("one connection can't take two seats", async () => {
    const { room, call } = await setUp();
    const phone = await call();
    await phone.hello("p1", "Sam");
    await phone.hello("p2", "Ana");
    expect(names(room)).toEqual(["Sam"]);
  });

  test("the 13th player is told the room is full", async () => {
    const { room, call } = await setUp();
    for (let i = 0; i < 12; i++) await (await call()).hello(`p${i}`, `Player ${i}`);
    const late = await call();
    await late.hello("late", "Late");
    expect(late.log).toEqual([{ v: 1, type: "full" }, "closed"]);
    expect(room.players).toHaveLength(12);
  });

  test("a phone that drops is marked, and gets its seat back by joining again", async () => {
    const { room, call } = await setUp();
    const [before, other] = [await call(), await call()];
    await before.hello("p1", "Sam");
    await other.hello("p2", "Ana");
    before.connection.close();
    await flush();
    expect(room.players).toMatchObject([{ name: "Sam", connected: false }, { name: "Ana", connected: true }]);

    const after = await call();
    await after.hello("p1", "Sam");
    expect(after.log).toMatchObject([{ type: "welcome", name: "Sam", seat: 0 }, { type: "state" }]);
    expect(room.players).toMatchObject([{ name: "Sam", connected: true }, { name: "Ana", connected: true }]);
  });

  test("joining again before the old connection is gone doesn't leave the player marked as dropped", async () => {
    const { room, call } = await setUp();
    const [before, after] = [await call(), await call()];
    await before.hello("p1", "Sam");
    await after.hello("p1", "Sam");
    expect(before.connection.open).toBe(false);
    expect(room.players).toMatchObject([{ name: "Sam", connected: true }]);
  });
});

describe("removing a player", () => {
  test("tells the phone, hangs up and frees the seat", async () => {
    const { room, call } = await setUp();
    const [sam, ana] = [await call(), await call()];
    await sam.hello("p1", "Sam");
    await ana.hello("p2", "Ana");
    room.kick("p1");
    expect(names(room)).toEqual(["Ana"]);
    await flush();
    expect(sam.log.slice(2)).toEqual([{ v: 1, type: "kicked" }, "closed"]);
    expect(ana.connection.open).toBe(true);
    expect(names(room)).toEqual(["Ana"]);
  });

  test("works on a player who has dropped", async () => {
    const { room, call } = await setUp();
    const sam = await call();
    await sam.hello("p1", "Sam");
    sam.connection.close();
    await flush();
    room.kick("p1");
    expect(room.players).toEqual([]);
  });
});

test("closing the room hangs up on everyone", async () => {
  const { room, call } = await setUp();
  const sam = await call();
  await sam.hello("p1", "Sam");
  room.close();
  await flush();
  expect(sam.log.at(-1)).toBe("closed");
  await expect(call()).rejects.toMatchObject({ code: "peer-not-found" });
});

describe("playing a clue", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  /** A room showing the test clue, with Sam, Ana and Bo in it. */
  async function setUpClue() {
    const { room, call } = await setUp();
    const enter = async (playerId: string, name: string) => {
      const phone = await call();
      await phone.hello(playerId, name);
      return {
        ...phone,
        buzz: (clueId = "r0-c0-0") => phone.send({ v: 1, type: "buzz", clueId }),
        state: () => phone.log.findLast((message) => (message as Message).type === "state") as State,
      };
    };
    const [sam, ana, bo] = [await enter("p1", "Sam"), await enter("p2", "Ana"), await enter("p3", "Bo")];
    room.startClue(TEST_CLUE_ID, TEST_CLUE);
    await flush();
    return { room, enter, sam, ana, bo, all: [sam, ana, bo] };
  }

  const scores = (room: HostRoom) => room.players.map((player) => player.score);

  test("every phone gets a new state with each change", async () => {
    const { room, all } = await setUpClue();
    const base = { v: 1, type: "state", yourScore: 0, clueId: "r0-c0-0" };
    for (const phone of all) expect(phone.state()).toEqual({ ...base, seq: 1, phase: "clue", buzzersOpen: false } as State);
    room.openBuzzers();
    await flush();
    for (const phone of all) expect(phone.state()).toEqual({ ...base, seq: 2, phase: "open", buzzersOpen: true } as State);
  });

  test("the first buzz to arrive wins, and every phone hears who it was before anything else", async () => {
    const { room, sam, ana, bo, all } = await setUpClue();
    room.openBuzzers();
    await flush();
    const seen = all.map((phone) => phone.log.length);
    await Promise.all([ana.buzz(), sam.buzz(), bo.buzz()]);
    expect(room.clue).toMatchObject({ phase: "answering", answeringId: "p2", tried: ["p2"], lockouts: [] });
    all.forEach((phone, i) => {
      expect(phone.log.slice(seen[i])).toMatchObject([
        { type: "buzzResult", winnerId: "p2" },
        { type: "state", phase: "answering", buzzersOpen: false, answeringId: "p2" },
      ]);
    });
  });

  test("correct adds the value and ends the clue", async () => {
    const { room, ana, all } = await setUpClue();
    room.openBuzzers();
    await ana.buzz();
    room.judge(true);
    await flush();
    expect(scores(room)).toEqual([0, 200, 0]);
    expect(room.clue!.phase).toBe("done");
    expect(all.map((phone) => phone.state())).toMatchObject([0, 200, 0].map((yourScore) => ({ phase: "board", buzzersOpen: false, yourScore })));
    expect(ana.state()).not.toHaveProperty("answeringId");
  });

  test("incorrect subtracts it, and opens the buzzers for the others", async () => {
    const { room, sam, ana } = await setUpClue();
    room.openBuzzers();
    await ana.buzz();
    room.judge(false);
    await flush();
    expect(scores(room)).toEqual([0, -200, 0]);
    expect(ana.state()).toMatchObject({ phase: "open", alreadyTried: true, yourScore: -200 });
    expect(sam.state()).toMatchObject({ phase: "open", buzzersOpen: true });
    expect(sam.state()).not.toHaveProperty("alreadyTried");
    await ana.buzz();
    expect(room.clue!.phase).toBe("open");
    await sam.buzz();
    expect(room.clue!.answeringId).toBe("p1");
  });

  test("skip changes no scores, and scores last into the next clue and the lobby", async () => {
    const { room, sam, ana } = await setUpClue();
    room.openBuzzers();
    await ana.buzz();
    room.judge(false);
    await sam.buzz();
    room.skip();
    expect(scores(room)).toEqual([0, -200, 0]);
    room.startClue(TEST_CLUE_ID, TEST_CLUE);
    await flush();
    expect(ana.state()).toMatchObject({ phase: "clue", yourScore: -200 });
    expect(ana.state()).not.toHaveProperty("alreadyTried");
    room.backToLobby();
    await flush();
    expect(ana.state()).toMatchObject({ phase: "lobby", yourScore: -200 });
  });

  test("buzzing early locks that phone for half a second, then frees it", async () => {
    jest.useFakeTimers();
    const { room, sam, ana } = await setUpClue();
    await ana.buzz();
    expect(ana.state()).toMatchObject({ phase: "clue", lockedOutUntil: Date.now() + 500 });
    expect(sam.state()).not.toHaveProperty("lockedOutUntil");

    room.openBuzzers();
    jest.advanceTimersByTime(499);
    await ana.buzz();
    expect(room.clue!.phase).toBe("open");
    expect(ana.state()).toHaveProperty("lockedOutUntil");
    jest.advanceTimersByTime(1);
    await flush();
    expect(ana.state()).toMatchObject({ phase: "open", buzzersOpen: true });
    expect(ana.state()).not.toHaveProperty("lockedOutUntil");
    await ana.buzz();
    expect(room.clue!.answeringId).toBe("p2");
  });

  test("two lockouts each end on time", async () => {
    jest.useFakeTimers();
    const { sam, ana } = await setUpClue();
    await ana.buzz();
    jest.advanceTimersByTime(200);
    await sam.buzz();
    jest.advanceTimersByTime(300);
    await flush();
    expect(ana.state()).not.toHaveProperty("lockedOutUntil");
    expect(sam.state()).toHaveProperty("lockedOutUntil");
    jest.advanceTimersByTime(200);
    await flush();
    expect(sam.state()).not.toHaveProperty("lockedOutUntil");
  });

  test("closing the room stops the lockout timer", async () => {
    jest.useFakeTimers();
    const { room, ana } = await setUpClue();
    await ana.buzz();
    expect(jest.getTimerCount()).toBe(1);
    room.close();
    expect(jest.getTimerCount()).toBe(0);
  });

  test("a buzz for another clue, or from a phone that hasn't joined, is dropped", async () => {
    const { room, call } = await setUp();
    const [ana, stranger] = [await call(), await call()];
    await ana.hello("p2", "Ana");
    await ana.send({ v: 1, type: "buzz", clueId: "r0-c0-0" });
    expect(room.clue).toBeNull();
    room.startClue(TEST_CLUE_ID, TEST_CLUE);
    room.openBuzzers();
    await stranger.send({ v: 1, type: "buzz", clueId: "r0-c0-0" });
    await ana.send({ v: 1, type: "buzz", clueId: "r0-c0-1" });
    expect(room.clue).toMatchObject({ phase: "open", lockouts: [] });
  });

  test("a phone that joins in the middle can play, and one that comes back has still had its try", async () => {
    const { room, enter, ana } = await setUpClue();
    room.openBuzzers();
    await ana.buzz();
    room.judge(false);
    ana.connection.close();
    const [back, cy] = [await enter("p2", "Ana"), await enter("p4", "Cy")];
    expect(back.state()).toMatchObject({ phase: "open", alreadyTried: true, yourScore: -200 });
    expect(cy.state()).toMatchObject({ phase: "open", buzzersOpen: true, clueId: "r0-c0-0" });
    await cy.buzz();
    expect(room.clue!.answeringId).toBe("p4");
  });

  test("removing whoever is replying opens the buzzers again", async () => {
    const { room, sam, ana } = await setUpClue();
    room.openBuzzers();
    await ana.buzz();
    room.kick("p2");
    await flush();
    expect(room.clue).toMatchObject({ phase: "open", answeringId: null });
    expect(sam.state()).toMatchObject({ phase: "open", buzzersOpen: true });
    expect(sam.state()).not.toHaveProperty("answeringId");
  });
});
