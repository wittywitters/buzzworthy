// The rules for one clue: who buzzed first, who is locked out for buzzing too
// early, who has had their try, and what each reply does to the score. The host
// runs these and phones only show the outcome. See "Buzzing and fairness" in
// docs/DESIGN.md.
//
// Nothing here knows about the network, the screen or the time. Each function
// takes the clue as it stands and returns it as it is next, or the very same
// object when nothing changed. `now` is in whole milliseconds, on the host's clock.

import type { Clue, ClueId } from "../boards/schema";

/** How long buzzing too early locks a player out. */
export const EARLY_LOCKOUT_MS = 500;

export interface ClueInPlay {
  readonly id: ClueId;
  readonly clue: Clue;
  /**
   * "clue": shown, buzzers closed. "open": buzzers open. "answering": someone
   * buzzed and is replying. "done": judged correct, or skipped.
   */
  readonly phase: "clue" | "open" | "answering" | "done";
  /** Who is replying. Null outside "answering". */
  readonly answeringId: string | null;
  /** Who has buzzed in on this clue. They can't again. */
  readonly tried: readonly string[];
  /** Who buzzed too early, and when they may buzz again. Can include lockouts that are over. */
  readonly lockouts: readonly Lockout[];
}

export interface Lockout {
  readonly playerId: string;
  readonly until: number;
}

export interface ScoreChange {
  readonly playerId: string;
  readonly points: number;
}

/** Show a clue, with the buzzers closed. */
export function startClue(id: ClueId, clue: Clue): ClueInPlay {
  return { id, clue, phase: "clue", answeringId: null, tried: [], lockouts: [] };
}

export function openBuzzers(state: ClueInPlay): ClueInPlay {
  return state.phase === "clue" ? { ...state, phase: "open" } : state;
}

/**
 * A buzz arrived. Call this in the order they arrive: with the buzzers open, the
 * first from a player who may buzz wins. Before that, it locks the player out.
 */
export function buzz(state: ClueInPlay, playerId: string, now: number): ClueInPlay {
  if (state.phase === "clue") {
    // Buzzing again while locked out starts the wait over, so hammering the buzzer doesn't pay.
    const others = state.lockouts.filter((lockout) => lockout.playerId !== playerId);
    return { ...state, lockouts: [...others, { playerId, until: now + EARLY_LOCKOUT_MS }] };
  }
  // While someone is replying, a buzz is one that lost the race. It isn't too early, so there's no lockout.
  if (state.phase !== "open" || hasTried(state, playerId) || lockedOutUntil(state, playerId, now) !== undefined) return state;
  return { ...state, phase: "answering", answeringId: playerId, tried: [...state.tried, playerId] };
}

/**
 * The host judged the reply. Correct adds the clue's value and ends the clue.
 * Incorrect subtracts it and opens the buzzers for everyone who hasn't tried.
 * `score` is null if nobody was replying.
 */
export function judge(state: ClueInPlay, correct: boolean): { state: ClueInPlay; score: ScoreChange | null } {
  const { answeringId: playerId, clue } = state;
  if (playerId === null) return { state, score: null };
  return {
    state: { ...state, phase: correct ? "done" : "open", answeringId: null },
    score: { playerId, points: correct ? clue.value : -clue.value },
  };
}

/** End the clue with no score change. */
export function skip(state: ClueInPlay): ClueInPlay {
  return state.phase === "done" ? state : { ...state, phase: "done", answeringId: null };
}

/** A player was removed from the game. If they were replying, the buzzers open again. */
export function removePlayer(state: ClueInPlay, playerId: string): ClueInPlay {
  return state.answeringId === playerId ? { ...state, phase: "open", answeringId: null } : state;
}

export function hasTried(state: ClueInPlay, playerId: string): boolean {
  return state.tried.includes(playerId);
}

/** When this player's lockout ends, or undefined if they aren't locked out. */
export function lockedOutUntil(state: ClueInPlay, playerId: string, now: number): number | undefined {
  return state.lockouts.find((lockout) => lockout.playerId === playerId && lockout.until > now)?.until;
}

/** When the next lockout ends, or undefined if nobody is locked out. */
export function nextLockoutEnd(state: ClueInPlay, now: number): number | undefined {
  const ends = state.lockouts.map((lockout) => lockout.until).filter((until) => until > now);
  return ends.length > 0 ? Math.min(...ends) : undefined;
}
