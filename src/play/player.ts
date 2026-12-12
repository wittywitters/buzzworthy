// Who this phone is. Kept in storage, so a player who comes back gets the same seat.

import { parseName } from "../net/protocol";
import { randomHex } from "../random";
import type { Store } from "../storage";

const PLAYER_KEY = "player";

export interface SavedPlayer {
  id: string;
  /** The name last typed. Empty if none yet. */
  name: string;
}

/** The saved player, or a new one, which isn't saved until savePlayer. */
export function loadPlayer(store: Store): SavedPlayer {
  const saved = store.getJson(PLAYER_KEY) as Partial<SavedPlayer> | null;
  const id = saved?.id;
  return {
    // Anything that isn't one of our IDs would be dropped by the host.
    id: typeof id === "string" && /^[0-9a-f]{32}$/.test(id) ? id : randomHex(),
    name: parseName(saved?.name) ?? "",
  };
}

export function savePlayer(store: Store, player: SavedPlayer): void {
  store.setJson(PLAYER_KEY, player);
}
