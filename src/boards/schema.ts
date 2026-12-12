// Board files: their types, clue IDs, and a validator whose messages are shown
// to people as they are. The format is described under "Boards" in docs/DESIGN.md.

export const BOARD_VERSION = 1;
export const MAX_CATEGORIES = 6;
export const MAX_CLUES = 5;

export interface Clue {
  /** Points: a whole number above 0. */
  value: number;
  /** What the host reads out (written as an answer). */
  clue: string;
  /** What the player should reply (the matching question). */
  response: string;
  /** A hidden-wager clue. */
  wager?: boolean;
}

export interface Category {
  name: string;
  clues: Clue[];
}

export interface Round {
  name: string;
  categories: Category[];
}

export interface FinalClue {
  category: string;
  clue: string;
  response: string;
}

export interface Board {
  version: typeof BOARD_VERSION;
  title: string;
  rounds: Round[];
  final?: FinalClue;
}

// --- Clue IDs -------------------------------------------------------------

/** The final clue's ID. It has no place on the grid, so it gets a name of its own. */
export const FINAL_CLUE_ID = "final";

/** A clue on the grid by position, counting from zero: "r0-c2-4" is round 1, category 3, clue 5. */
export type GridClueId = `r${number}-c${number}-${number}`;
export type ClueId = GridClueId | typeof FINAL_CLUE_ID;

export interface CluePosition {
  round: number;
  category: number;
  row: number;
}

const GRID_CLUE_ID = /^r(0|[1-9]\d{0,2})-c(0|[1-9]\d{0,2})-(0|[1-9]\d{0,2})$/;

export function clueId(round: number, category: number, row: number): GridClueId {
  return `r${round}-c${category}-${row}`;
}

/** The position in a grid clue ID, or null if it isn't one. */
export function parseClueId(id: string): CluePosition | null {
  const match = GRID_CLUE_ID.exec(id);
  if (!match) return null;
  return { round: Number(match[1]), category: Number(match[2]), row: Number(match[3]) };
}

/** Whether this is written like a clue ID. The board may still have no such clue. */
export function isClueId(value: unknown): value is ClueId {
  return typeof value === "string" && (value === FINAL_CLUE_ID || GRID_CLUE_ID.test(value));
}

/** The grid clue with this ID, or undefined if the board has none. */
export function findClue(board: Board, id: string): Clue | undefined {
  const at = parseClueId(id);
  return at ? board.rounds[at.round]?.categories[at.category]?.clues[at.row] : undefined;
}

// --- Validation -----------------------------------------------------------

export type BoardResult = { ok: true; board: Board } | { ok: false; errors: string[] };

/**
 * Check a board from a file or storage. On success the board is a fresh copy
 * holding only known fields. On failure `errors` lists every problem found.
 */
export function validateBoard(data: unknown): BoardResult {
  if (!isRecord(data)) return { ok: false, errors: ["This isn't a Buzzworthy board."] };
  if (data.version !== BOARD_VERSION) {
    const message =
      typeof data.version === "number" && data.version > BOARD_VERSION
        ? `This board needs a newer version of Buzzworthy (board version ${data.version}).`
        : `This isn't a Buzzworthy board: its version should be ${BOARD_VERSION}.`;
    return { ok: false, errors: [message] };
  }

  const errors: string[] = [];

  /** Reads a text field, noting a problem if it's missing, blank or not text. */
  function text(from: Record<string, unknown>, field: string, where: string, label = field): string {
    const value = from[field];
    if (typeof value === "string" && value.trim() !== "") return value;
    errors.push(value === undefined || value === null || typeof value === "string" ? `${where} has no ${label}` : `${where}: the ${label} must be text`);
    return "";
  }

  /** Reads a list of 1 to `max` objects. Entries that aren't objects are noted and skipped. */
  function list<T>(
    value: unknown,
    max: number,
    parent: string,
    plural: string,
    nameOf: (n: number) => string,
    read: (item: Record<string, unknown>, where: string) => T,
  ): T[] {
    if (!Array.isArray(value) || value.length === 0) {
      errors.push(`${parent} has no ${plural}`);
      return [];
    }
    if (value.length > max) errors.push(`${parent} has ${value.length} ${plural} (the most is ${max})`);
    const items: T[] = [];
    value.forEach((item: unknown, i) => {
      const where = nameOf(i + 1);
      if (isRecord(item)) items.push(read(item, where));
      else errors.push(`${where} isn't written correctly`);
    });
    return items;
  }

  function readClue(raw: Record<string, unknown>, where: string): Clue {
    const { value, wager } = raw;
    if (value === undefined || value === null) errors.push(`${where} has no value`);
    else if (!isPoints(value)) errors.push(`${where}: the value must be a whole number above 0`);
    if (wager !== undefined && typeof wager !== "boolean") errors.push(`${where}: "wager" must be true or false`);
    return {
      value: isPoints(value) ? value : 0,
      clue: text(raw, "clue", where, "clue text"),
      response: text(raw, "response", where),
      ...(typeof wager === "boolean" ? { wager } : {}),
    };
  }

  const title = text(data, "title", "The board");
  const rounds = list(
    data.rounds,
    Infinity,
    "The board",
    "rounds",
    (r) => `Round ${r}`,
    (round, inRound): Round => ({
      name: text(round, "name", inRound),
      categories: list(
        round.categories,
        MAX_CATEGORIES,
        inRound,
        "categories",
        (c) => `${inRound}, category ${c}`,
        (category, inCategory): Category => ({
          name: text(category, "name", inCategory),
          clues: list(category.clues, MAX_CLUES, inCategory, "clues", (n) => `${inCategory}, clue ${n}`, readClue),
        }),
      ),
    }),
  );

  const board: Board = { version: BOARD_VERSION, title, rounds };
  if (data.final !== undefined && data.final !== null) {
    const where = "The final clue";
    if (isRecord(data.final)) {
      board.final = {
        category: text(data.final, "category", where),
        clue: text(data.final, "clue", where, "clue text"),
        response: text(data.final, "response", where),
      };
    } else errors.push(`${where} isn't written correctly`);
  }

  return errors.length === 0 ? { ok: true, board } : { ok: false, errors };
}

/** Check the text of a `.json` board file. */
export function parseBoardFile(text: string): BoardResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false, errors: ["This file isn't valid JSON, so it can't be a Buzzworthy board."] };
  }
  return validateBoard(data);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPoints(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) > 0;
}
