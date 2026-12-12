// What players and hosts read when something goes wrong.

import { MAX_PLAYERS } from "./net/protocol";
import { TransportError, type TransportErrorCode } from "./net/transport";

export type Problem =
  | TransportErrorCode
  /** All the seats are taken. */
  | "full"
  /** The host removed this player. */
  | "kicked"
  /** The connection to the host ended after joining. */
  | "lost"
  /** A bug. The console has the details. */
  | "unknown";

/** Turns a caught error into a Problem. */
export function problemFrom(error: unknown): Problem {
  console.error(error);
  return error instanceof TransportError ? error.code : "unknown";
}

/** `code` is the room's, for the messages that name it. */
export function problemText(problem: Problem, code = ""): string {
  switch (problem) {
    case "broker-unreachable":
      return "Can't reach the matchmaking server. Check your internet and try again.";
    case "peer-unreachable":
      return "Couldn't reach the host. Try again. If it still doesn't work, switch your phone between Wi-Fi and mobile data.";
    case "peer-not-found":
      return `Room ${code} not found. Check the code on the TV.`;
    case "unsupported":
      return "This browser can't connect to a game. Try an up-to-date Chrome, Safari, Edge or Firefox.";
    case "full":
      return `Room ${code} is full. The most is ${MAX_PLAYERS} players.`;
    case "kicked":
      return `The host removed you from room ${code}. You can join again.`;
    case "lost":
      return "Lost the connection to the host. Join again to get your place back.";
    case "id-taken":
    case "closed":
    case "unknown":
      return "Something went wrong. Please try again.";
  }
}
