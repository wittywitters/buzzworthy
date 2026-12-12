// Who is in the room: names, seats and scores. No network or DOM code.

import { MAX_PLAYERS, NAME_MAX } from "../net/protocol";

export interface Player {
  readonly id: string;
  /** Unlike any other player's. */
  readonly name: string;
  /** From 0 to MAX_PLAYERS - 1. Kept until the player is removed. */
  readonly seat: number;
  readonly score: number;
  /** False once their connection ends. They keep their place. */
  readonly connected: boolean;
}

interface Entry extends Player {
  /** The name they typed, before any number was added. */
  readonly typedName: string;
}

export class Roster {
  private readonly entries = new Map<string, Entry>();

  /** Everyone, in seat order. */
  get players(): readonly Player[] {
    return [...this.entries.values()].sort((a, b) => a.seat - b.seat);
  }

  /**
   * Seat a player. Someone who already has a seat gets it back, with their
   * score. Null if they're new and the room is full. `name` has been through parseName.
   */
  join(id: string, name: string): Player | null {
    const known = this.entries.get(id);
    if (!known && this.entries.size >= MAX_PLAYERS) return null;
    // Keep the name they had, even if an earlier "Sam" has left and the number isn't needed any more.
    const sameName = known && (name === known.typedName || name === known.name);
    const entry: Entry = {
      id,
      name: sameName ? known.name : this.freeName(id, name),
      typedName: sameName ? known.typedName : name,
      seat: known?.seat ?? this.freeSeat(),
      score: known?.score ?? 0,
      connected: true,
    };
    this.entries.set(id, entry);
    return entry;
  }

  disconnect(id: string): void {
    const entry = this.entries.get(id);
    if (entry) this.entries.set(id, { ...entry, connected: false });
  }

  /** Add points, or take them away if negative. */
  addScore(id: string, points: number): void {
    const entry = this.entries.get(id);
    if (entry) this.entries.set(id, { ...entry, score: entry.score + points });
  }

  remove(id: string): void {
    this.entries.delete(id);
  }

  private freeSeat(): number {
    const taken = new Set([...this.entries.values()].map((entry) => entry.seat));
    let seat = 0;
    while (taken.has(seat)) seat++;
    return seat;
  }

  /** The name, or the name with the first free number added: "Sam", "Sam 2", "Sam 3". */
  private freeName(id: string, name: string): string {
    // "sam" and "Sam" sound the same when the host reads them out, so they count as the same.
    const key = (text: string) => text.normalize("NFKC").toLowerCase();
    const taken = new Set([...this.entries.values()].filter((entry) => entry.id !== id).map((entry) => key(entry.name)));
    let free = name;
    for (let number = 2; taken.has(key(free)); number++) {
      const suffix = ` ${number}`;
      // Long names are cut, so the number always fits.
      free = [...name].slice(0, NAME_MAX - suffix.length).join("").trimEnd() + suffix;
    }
    return free;
  }
}
