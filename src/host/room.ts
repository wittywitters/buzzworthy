// The host's side of a room: claims a code, seats the phones that say hello,
// and removes players. No DOM code.

import { PROTOCOL_VERSION, parsePhoneMessage } from "../net/protocol";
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
  /** Called after every change to `players`. */
  onChange: () => void = () => {};
  private readonly roster = new Roster();
  /** The live connection of each connected player, by player ID. */
  private readonly links = new Map<string, Connection>();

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

  /** Remove a player and free their seat. Nothing stops them joining again as someone new. */
  kick(playerId: string): void {
    const link = this.links.get(playerId);
    this.links.delete(playerId);
    this.roster.remove(playerId);
    link?.send({ v: PROTOCOL_VERSION, type: "kicked" });
    link?.close();
    this.onChange();
  }

  /** End the room for everyone. */
  close(): void {
    this.onChange = () => {};
    this.transport.close();
  }

  private accept(connection: Connection): void {
    let playerId: string | null = null;
    connection.onMessage((data) => {
      const message = parsePhoneMessage(data);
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
}
