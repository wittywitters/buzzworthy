// The phases of a game, as listed under "Phases" in docs/DESIGN.md.

export const PHASES = [
  /** Players are joining; no game yet. */
  "lobby",
  /** Picking a clue. */
  "board",
  /** Hidden-wager clue: the player in control is entering a wager. */
  "wager",
  /** The clue is shown, buzzers closed. */
  "clue",
  /** Buzzers open. */
  "open",
  /** One player has buzzed and is replying. */
  "answering",
  /** Final round: players are entering wagers. */
  "finalWager",
  /** Final round: the clue is shown and phones take typed replies. */
  "finalClue",
  /** Final round: the host reveals and judges each reply. */
  "finalReveal",
  /** The game is over. */
  "ended",
] as const;

export type Phase = (typeof PHASES)[number];

export function isPhase(value: unknown): value is Phase {
  return (PHASES as readonly unknown[]).includes(value);
}
