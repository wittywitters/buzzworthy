import { describe, expect, test } from "bun:test";
import { PHASES } from "../game/phase";
import { type HostMessage, parseHostMessage, parseName, parsePhoneMessage, type PhoneMessage, type State } from "./protocol";

const phoneMessages: PhoneMessage[] = [
  { v: 1, type: "hello", playerId: "p-1", name: "Sam" },
  { v: 1, type: "buzz", clueId: "r0-c2-4" },
  { v: 1, type: "wager", clueId: "final", amount: 0 },
  { v: 1, type: "response", clueId: "final", text: "What is honey?" },
  { v: 1, type: "ping" },
  { v: 1, type: "pong" },
];

const smallState: State = { v: 1, type: "state", seq: 0, phase: "lobby", buzzersOpen: false, yourScore: -200 };
const fullState: State = {
  ...smallState,
  seq: 12,
  phase: "open",
  clueId: "r1-c0-0",
  buzzersOpen: true,
  lockedOutUntil: 1_790_000_000_000,
  answeringId: "p-2",
  alreadyTried: true,
  wager: { category: "Bees", max: 800 },
  respond: { category: "Bees", msLeft: 30_000 },
};

const hostMessages: HostMessage[] = [
  { v: 1, type: "welcome", playerId: "p-1", name: "Sam 2", seat: 0, score: -100 },
  smallState,
  fullState,
  { v: 1, type: "buzzResult", winnerId: "p-1" },
  { v: 1, type: "replaced" },
  { v: 1, type: "kicked" },
  { v: 1, type: "full" },
  { v: 1, type: "ping" },
  { v: 1, type: "pong" },
];

const overTheWire = (message: unknown): unknown => JSON.parse(JSON.stringify(message));

describe("good messages", () => {
  test.each(phoneMessages.map((m) => [m.type, m] as const))("phone -> host: %s", (_type, message) => {
    expect(parsePhoneMessage(overTheWire(message))).toEqual(message);
  });

  test.each(hostMessages.map((m) => [m.type, m] as const))("host -> phone: %s", (_type, message) => {
    expect(parseHostMessage(overTheWire(message))).toEqual(message);
  });

  test.each([...PHASES])("a state can be in phase %s", (phase) => {
    expect(parseHostMessage({ ...smallState, phase })).toEqual({ ...smallState, phase });
  });

  test("unknown fields are left out", () => {
    expect(parsePhoneMessage({ v: 1, type: "buzz", clueId: "r0-c0-0", score: 9999 })).toEqual({ v: 1, type: "buzz", clueId: "r0-c0-0" });
  });

  test("names and replies are trimmed, and a reply may be blank", () => {
    expect(parsePhoneMessage({ v: 1, type: "hello", playerId: "p", name: "  Sam " })).toMatchObject({ name: "Sam" });
    expect(parsePhoneMessage({ v: 1, type: "response", clueId: "final", text: "  " })).toMatchObject({ text: "" });
  });
});

describe("bad input is dropped", () => {
  const junk = [undefined, null, 0, "", "ping", true, [], [1], {}, { type: "ping" }, { v: 1 }, { v: 1, type: 3 }, { v: 2, type: "ping" }, { v: "1", type: "ping" }];
  test.each(junk.map((value) => [JSON.stringify(value) ?? "undefined", value] as const))("junk: %s", (_label, value) => {
    expect(parsePhoneMessage(value)).toBeNull();
    expect(parseHostMessage(value)).toBeNull();
  });

  test("unknown types, including names every object has", () => {
    for (const type of ["nope", "toString", "constructor", "__proto__"]) {
      expect(parsePhoneMessage({ v: 1, type })).toBeNull();
      expect(parseHostMessage({ v: 1, type })).toBeNull();
    }
  });

  test("messages going the wrong way", () => {
    const bothWays = ["ping", "pong"];
    for (const message of phoneMessages) if (!bothWays.includes(message.type)) expect(parseHostMessage(message)).toBeNull();
    for (const message of hostMessages) if (!bothWays.includes(message.type)) expect(parsePhoneMessage(message)).toBeNull();
  });

  test("any listed field missing", () => {
    const optional = ["clueId", "lockedOutUntil", "answeringId", "alreadyTried", "wager", "respond"];
    const check = (message: object, parse: (data: unknown) => unknown) => {
      for (const key of Object.keys(message)) {
        if (message === fullState && optional.includes(key)) continue;
        expect([key, parse({ ...message, [key]: undefined })]).toEqual([key, null]);
      }
    };
    for (const message of phoneMessages) check(message, parsePhoneMessage);
    for (const message of hostMessages) check(message, parseHostMessage);
  });

  test.each([
    ["hello", { playerId: "", name: "Sam" }],
    ["hello", { playerId: "x".repeat(65), name: "Sam" }],
    ["hello", { playerId: 7, name: "Sam" }],
    ["hello", { playerId: "p", name: "   " }],
    ["hello", { playerId: "p", name: "x".repeat(17) }],
    ["buzz", { clueId: "r0-c0" }],
    ["buzz", { clueId: 4 }],
    ["wager", { clueId: "final", amount: -1 }],
    ["wager", { clueId: "final", amount: 1.5 }],
    ["wager", { clueId: "final", amount: "100" }],
    ["wager", { clueId: "final", amount: null }],
    ["wager", { clueId: "final", amount: Infinity }],
    ["response", { clueId: "final", text: "x".repeat(201) }],
    ["response", { clueId: "final", text: { toString: "x" } }],
  ])("%s with %j", (type, fields) => {
    expect(parsePhoneMessage({ v: 1, type, ...fields })).toBeNull();
  });

  test.each([
    [{ seq: -1 }],
    [{ seq: 1.5 }],
    [{ phase: "paused" }],
    [{ buzzersOpen: "yes" }],
    [{ yourScore: "0" }],
    [{ clueId: "nope" }],
    [{ clueId: null }],
    [{ lockedOutUntil: "soon" }],
    [{ answeringId: "" }],
    [{ alreadyTried: 1 }],
    [{ wager: 100 }],
    [{ wager: { category: "Bees" } }],
    [{ respond: { category: 1, msLeft: 5 } }],
  ])("state with %j", (fields) => {
    expect(parseHostMessage({ ...smallState, ...fields })).toBeNull();
  });
});

describe("parseName", () => {
  test("takes 1 to 16 characters, trimmed", () => {
    expect(parseName(" Sam ")).toBe("Sam");
    expect(parseName("x".repeat(16))).toBe("x".repeat(16));
    expect(parseName("🐝".repeat(16))).toBe("🐝".repeat(16));
    expect(parseName("🐝".repeat(17))).toBeNull();
    expect(parseName("")).toBeNull();
    expect(parseName(undefined)).toBeNull();
  });
});
