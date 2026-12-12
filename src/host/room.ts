// The host's side of a room: claims a code, seats the phones that say hello,
// removes players, and runs the clue in play. Every decision is made here or in
// the code it calls, never on a phone. No DOM code.

import type { Clue, ClueId } from "../boards/schema";
import { buzz, type ClueInPlay, hasTried, judge, lockedOutUntil, nextLockoutEnd, openBuzzers, removePlayer, skip, startClue } from "../game/clue";
import { PROTOCOL_VERSION, parsePhoneMessage, type State } from "../net/protocol";
import { createRoomCode, hostPeerId } from "../net/roomCode";
import { type Connection, type OpenTransport, type Transport, TransportError } from "../net/transport";
import { randomHex } from "../random";
import type { Store } from "../storage";
import { type Player, Roster } from "./roster";

/** Where the room is saved, as a SavedRoom. */
export const ROOM_KEY = "room";

/** What a reloaded host needs to take its room back. */
export interface SavedRoom {
  code: string;
  token: string;
}

const CODE_TRIES = 10;

export interface CreateRoomOptions {
  open: OpenTransport;
  store: Store;
  /** For tests. */
  newCode?: () => string;
}

/** Open a new room under a code nobody is using. Rejects with a TransportError. */
export async function createRoom({ open, store, newCode = createRoomCode }: CreateRoomOptions): Promise<HostRoom> {
  for (let tries = 1; ; tries++) {
    const room: SavedRoom = { code: newCode(), token: randomHex() };
    try {
      const transport = await open({ id: hostPeerId(room.code), token: room.token });
      store.setJson(ROOM_KEY, room);
      return new HostRoom(room.code, transport);
    } catch (error) {
      const taken = error instanceof TransportError && error.code === "id-taken";
      if (!taken || tries >= CODE_TRIES) throw error;
    }
  }
}

export class HostRoom {
  /** Called after every change to `players` or `clue`. */
  onChange: () => void = () => {};
  private readonly roster = new Roster();
  /** The live connection of each connected player, by player ID. */
  private readonly links = new Map<string, Connection>();
  private inPlay: ClueInPlay | null = null;
  /** The `seq` of the last state sent. */
  private seq = 0;
  private lockoutTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    readonly code: string,
    private readonly transport: Transport,
  ) {
    transport.onConnection((connection) => this.accept(connection));
  }

  /** In seat order. */
  get players(): readonly Player[] {
    return this.roster.players;
  }

  /** The clue being played, or just finished. Null in the lobby. */
  get clue(): ClueInPlay | null {
    return this.inPlay;
  }

  /** Show a clue, with the buzzers closed. */
  startClue(id: ClueId, clue: Clue): void {
    this.setClue(startClue(id, clue));
  }

  openBuzzers(): void {
    if (this.inPlay) this.setClue(openBuzzers(this.inPlay));
  }

  /** Judge the reply of whoever buzzed in. */
  judge(correct: boolean): void {
    if (!this.inPlay) return;
    const { state, score } = judge(this.inPlay, correct);
    if (score) this.roster.addScore(score.playerId, score.points);
    this.setClue(state);
  }

  /** End the clue with no score change. */
  skip(): void {
    if (this.inPlay) this.setClue(skip(this.inPlay));
  }

  backToLobby(): void {
    this.setClue(null);
  }

  /** Remove a player and free their seat. Nothing stops them joining again as someone new. */
  kick(playerId: string): void {
    const link = this.links.get(playerId);
    this.links.delete(playerId);
    this.roster.remove(playerId);
    link?.send({ v: PROTOCOL_VERSION, type: "kicked" });
    link?.close();
    if (this.inPlay) this.setClue(removePlayer(this.inPlay, playerId));
    this.onChange();
  }

  /** End the room for everyone. */
  close(): void {
    this.onChange = () => {};
    clearTimeout(this.lockoutTimer);
    this.transport.close();
  }

  private accept(connection: Connection): void {
    let playerId: string | null = null;
    connection.onMessage((data) => {
      const message = parsePhoneMessage(data);
      if (message?.type === "buzz" && playerId !== null) return this.buzz(playerId, message.clueId);
      // One connection is one player: a second hello can't take another seat.
      if (message?.type !== "hello" || playerId !== null) return;
      const player = this.roster.join(message.playerId, message.name);
      if (!player) {
        connection.send({ v: PROTOCOL_VERSION, type: "full" });
        connection.close();
        return;
      }
      playerId = player.id;
      const old = this.links.get(player.id);
      this.links.set(player.id, connection);
      old?.close();
      const { id, name, seat, score } = player;
      connection.send({ v: PROTOCOL_VERSION, type: "welcome", playerId: id, name, seat, score });
      // A phone can join, or come back, in the middle of a clue.
      connection.send(this.stateFor(player, Date.now()));
      this.onChange();
    });
    connection.onClose(() => {
      // Not if they were removed, or have already come back on a newer connection.
      if (playerId === null || this.links.get(playerId) !== connection) return;
      this.links.delete(playerId);
      this.roster.disconnect(playerId);
      this.onChange();
    });
  }

  private buzz(playerId: string, clueId: ClueId): void {
    const before = this.inPlay;
    // It can be for an earlier clue, and arrive late.
    if (before?.id !== clueId) return;
    const after = buzz(before, playerId, Date.now());
    if (after.answeringId !== before.answeringId) {
      // Ahead of the states, so the other phones lock as soon as they can.
      for (const link of this.links.values()) link.send({ v: PROTOCOL_VERSION, type: "buzzResult", winnerId: playerId });
    }
    this.setClue(after);
  }

  private setClue(clue: ClueInPlay | null): void {
    if (clue === this.inPlay) return;
    this.inPlay = clue;
    this.sendStates();
    this.onChange();
  }

  /** Tell every phone how things stand, and again when the next lockout ends. */
  private sendStates(): void {
    // One reading for all of this. With two, a lockout could end in between and never be lifted.
    const now = Date.now();
    this.seq++;
    for (const player of this.players) this.links.get(player.id)?.send(this.stateFor(player, now));

    clearTimeout(this.lockoutTimer);
    const end = this.inPlay ? nextLockoutEnd(this.inPlay, now) : undefined;
    if (end !== undefined) this.lockoutTimer = setTimeout(() => this.sendStates(), end - now);
  }

  /** What one player's phone should show. */
  private stateFor({ id, score }: Player, now: number): State {
    const clue = this.inPlay;
    const state: State = { v: PROTOCOL_VERSION, type: "state", seq: this.seq, phase: "lobby", buzzersOpen: false, yourScore: score };
    if (!clue) return state;
    if (clue.phase === "done") return { ...state, phase: "board" };
    const until = lockedOutUntil(clue, id, now);
    return {
      ...state,
      phase: clue.phase,
      clueId: clue.id,
      buzzersOpen: clue.phase === "open",
      ...(until !== undefined && { lockedOutUntil: until }),
      ...(clue.answeringId !== null && { answeringId: clue.answeringId }),
      ...(hasTried(clue, id) && { alreadyTried: true }),
    };
  }
}
