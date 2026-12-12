// Every message between host and phones, and the parsers that check them.
// Described under "Message protocol" in docs/DESIGN.md: change both together.
//
// Anyone can connect to a room, so nothing from the network is trusted: run it
// through parsePhoneMessage (on the host) or parseHostMessage (on a phone) and
// drop it when the answer is null. Parsers never throw, and return a fresh
// object holding only the fields listed here.

import { type ClueId, isClueId } from "../boards/schema";
import { isPhase, type Phase } from "../game/phase";

export const PROTOCOL_VERSION = 1;
export const MAX_PLAYERS = 12;
export const NAME_MAX = 16;
export const RESPONSE_MAX = 200;
const PLAYER_ID_MAX = 64;

interface Base<Type extends string> {
  v: typeof PROTOCOL_VERSION;
  type: Type;
}

// Both directions: each side pings to see whether the other is still there, and answers with pong.
export type Ping = Base<"ping">;
export type Pong = Base<"pong">;

// Phone -> host

/** Sent on every connect. A known playerId gets the same seat and score back. */
export interface Hello extends Base<"hello"> {
  playerId: string;
  name: string;
}
export interface Buzz extends Base<"buzz"> {
  clueId: ClueId;
}
export interface Wager extends Base<"wager"> {
  clueId: ClueId;
  amount: number;
}
/** A typed reply in the final round. May be blank. */
export interface TypedResponse extends Base<"response"> {
  clueId: ClueId;
  text: string;
}

export type PhoneMessage = Hello | Buzz | Wager | TypedResponse | Ping | Pong;

// Host -> phone

export interface Welcome extends Base<"welcome"> {
  playerId: string;
  /** The name the host uses, which can differ from the one sent: a second Sam becomes "Sam 2". */
  name: string;
  /** Counts from zero. */
  seat: number;
  score: number;
}

/** Everything one phone needs to draw its screen. Sent in full on every change. */
export interface State extends Base<"state"> {
  /** Goes up by one with every change. A phone ignores a state with a lower seq than the last it applied. */
  seq: number;
  phase: Phase;
  clueId?: ClueId;
  buzzersOpen: boolean;
  /**
   * Set while this player is locked out for buzzing too early. The phone is
   * locked for as long as this is here: the host sends a new state without it
   * when the lockout ends. Milliseconds on the host's clock, which can be
   * minutes off from the phone's, so the phone doesn't work out the end itself.
   */
  lockedOutUntil?: number;
  yourScore: number;
  /** playerId of whoever is replying. Equal to this phone's own ID means "You're up". */
  answeringId?: string;
  /** This player has already tried the current clue and can't buzz again. */
  alreadyTried?: boolean;
  /** Set while this phone should ask for a wager, from 0 to max. */
  wager?: { category: string; max: number };
  /** Set while this phone should take a typed reply. A duration, not a time, because clocks differ. */
  respond?: { category: string; msLeft: number };
}

/** Someone buzzed first. Sent at once, so every other phone locks without waiting for a state. */
export interface BuzzResult extends Base<"buzzResult"> {
  winnerId: string;
}
/** The same player opened the game in a newer tab. */
export type Replaced = Base<"replaced">;
export type Kicked = Base<"kicked">;
/** The answer to a hello when every seat is taken. */
export type Full = Base<"full">;

export type HostMessage = Welcome | State | BuzzResult | Replaced | Kicked | Full | Ping | Pong;

export type Message = PhoneMessage | HostMessage;

/** Check something a phone sent. Null means drop it. */
export function parsePhoneMessage(data: unknown): PhoneMessage | null {
  return parseWith(phoneFields, data);
}

/** Check something the host sent. Null means drop it. */
export function parseHostMessage(data: unknown): HostMessage | null {
  return parseWith(hostFields, data);
}

/** A typed name as the game uses it: trimmed, 1 to 16 characters. Null if it can't be used. */
export function parseName(input: unknown): string | null {
  if (typeof input !== "string") return null;
  const name = input.trim();
  // Counted in whole characters, so an emoji is one and not two.
  return name !== "" && [...name].length <= NAME_MAX ? name : null;
}

// --- Parsing --------------------------------------------------------------

// Readers throw Invalid on a bad field. parseWith turns that into null.
class Invalid extends Error {}

type Raw = Record<string, unknown>;
/** For each message type, reads its fields (everything but v and type). */
type Fields<M extends Base<string>> = { [T in M["type"]]: (raw: Raw) => Omit<Extract<M, { type: T }>, "v" | "type"> };

const none = () => ({});

const phoneFields: Fields<PhoneMessage> = {
  hello: (raw) => ({ playerId: playerId(raw.playerId), name: parseName(raw.name) ?? fail() }),
  buzz: (raw) => ({ clueId: clue(raw.clueId) }),
  wager: (raw) => ({ clueId: clue(raw.clueId), amount: count(raw.amount) }),
  response: (raw) => {
    const reply = text(raw.text).trim();
    return { clueId: clue(raw.clueId), text: [...reply].length <= RESPONSE_MAX ? reply : fail() };
  },
  ping: none,
  pong: none,
};

const hostFields: Fields<HostMessage> = {
  welcome: (raw) => ({
    playerId: playerId(raw.playerId),
    name: parseName(raw.name) ?? fail(),
    seat: count(raw.seat),
    score: integer(raw.score),
  }),
  state: (raw) => ({
    seq: count(raw.seq),
    phase: isPhase(raw.phase) ? raw.phase : fail(),
    buzzersOpen: flag(raw.buzzersOpen),
    yourScore: integer(raw.yourScore),
    ...optional(raw, "clueId", clue),
    ...optional(raw, "lockedOutUntil", count),
    ...optional(raw, "answeringId", playerId),
    ...optional(raw, "alreadyTried", flag),
    ...optional(raw, "wager", (value) => {
      const from = record(value);
      return { category: text(from.category), max: count(from.max) };
    }),
    ...optional(raw, "respond", (value) => {
      const from = record(value);
      return { category: text(from.category), msLeft: count(from.msLeft) };
    }),
  }),
  buzzResult: (raw) => ({ winnerId: playerId(raw.winnerId) }),
  replaced: none,
  kicked: none,
  full: none,
  ping: none,
  pong: none,
};

function parseWith<M extends Base<string>>(fields: Fields<M>, data: unknown): M | null {
  try {
    const raw = record(data);
    if (raw.v !== PROTOCOL_VERSION || typeof raw.type !== "string" || !Object.hasOwn(fields, raw.type)) return null;
    const type = raw.type as M["type"];
    return { v: PROTOCOL_VERSION, type, ...fields[type](raw) } as unknown as M;
  } catch (error) {
    if (error instanceof Invalid) return null;
    throw error;
  }
}

function fail(): never {
  throw new Invalid();
}

function record(value: unknown): Raw {
  return typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : fail();
}

function text(value: unknown): string {
  return typeof value === "string" ? value : fail();
}

function flag(value: unknown): boolean {
  return typeof value === "boolean" ? value : fail();
}

function integer(value: unknown): number {
  return Number.isSafeInteger(value) ? (value as number) : fail();
}

/** A whole number, 0 or more. */
function count(value: unknown): number {
  const n = integer(value);
  return n >= 0 ? n : fail();
}

function clue(value: unknown): ClueId {
  return isClueId(value) ? value : fail();
}

function playerId(value: unknown): string {
  const id = text(value);
  return id !== "" && id.length <= PLAYER_ID_MAX ? id : fail();
}

/** The field if it's there. A field that is there but wrong spoils the whole message. */
function optional<K extends string, T>(raw: Raw, key: K, read: (value: unknown) => T): { [P in K]?: T } {
  return raw[key] === undefined ? {} : ({ [key]: read(raw[key]) } as { [P in K]?: T });
}
