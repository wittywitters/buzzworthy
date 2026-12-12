import { describe, expect, test } from "bun:test";
import { type Board, clueId, findClue, isClueId, parseBoardFile, parseClueId, validateBoard } from "./schema";

function sample(): Board {
  const clues = [100, 200, 300].map((value) => ({ value, clue: `Worth ${value}`, response: `What is ${value}?` }));
  const category = (name: string) => ({ name, clues: structuredClone(clues) });
  return {
    version: 1,
    title: "Sample",
    rounds: [
      { name: "Warm-up", categories: [category("Bees"), category("Bells"), category("Bugs")] },
      { name: "Double", categories: [category("Hives")] },
    ],
    final: { category: "Honey", clue: "It never spoils", response: "What is honey?" },
  };
}

/** The errors for a sample board after `change` has damaged it. */
function errorsAfter(change: (board: any) => void): string[] {
  const board = sample();
  change(board);
  const result = validateBoard(board);
  return result.ok ? [] : result.errors;
}

describe("clue IDs", () => {
  test("are r{round}-c{category}-{row}, from zero", () => {
    expect(clueId(0, 2, 4)).toBe("r0-c2-4");
    expect(parseClueId("r0-c2-4")).toEqual({ round: 0, category: 2, row: 4 });
    expect(parseClueId(clueId(11, 5, 0))).toEqual({ round: 11, category: 5, row: 0 });
  });

  test.each(["", "r0-c2", "r0-c2-4 ", "r-1-c0-0", "r01-c0-0", "R0-C2-4", "r0-c2-4-1", "final"])("%p has no grid position", (id) => {
    expect(parseClueId(id)).toBeNull();
  });

  test("isClueId also takes the final clue", () => {
    expect(isClueId("r1-c0-3")).toBe(true);
    expect(isClueId("final")).toBe(true);
    expect(isClueId("r1")).toBe(false);
    expect(isClueId(3)).toBe(false);
  });

  test("findClue looks a clue up on a board", () => {
    expect(findClue(sample(), "r1-c0-2")?.clue).toBe("Worth 300");
    expect(findClue(sample(), "r1-c1-0")).toBeUndefined();
    expect(findClue(sample(), "final")).toBeUndefined();
  });
});

describe("validateBoard", () => {
  test("accepts a good board and returns an equal copy", () => {
    const board = sample();
    board.rounds[0]!.categories[0]!.clues[1]!.wager = true;
    board.rounds[0]!.categories[0]!.clues[2]!.wager = false;
    const result = validateBoard(board);
    expect(result).toEqual({ ok: true, board });
    expect(result.ok && result.board).not.toBe(board);
  });

  test("the final clue is optional, and unknown fields are dropped", () => {
    const { final: _, ...board } = sample();
    expect(validateBoard({ ...board, extra: 1 })).toEqual({ ok: true, board });
  });

  test("names the round, category and clue", () => {
    expect(errorsAfter((b) => delete b.rounds[0].categories[2].clues[1].response)).toEqual(["Round 1, category 3, clue 2 has no response"]);
    expect(errorsAfter((b) => (b.rounds[1].categories[0].clues[0].clue = "  "))).toEqual(["Round 2, category 1, clue 1 has no clue text"]);
    expect(errorsAfter((b) => (b.rounds[1].categories[0].name = ""))).toEqual(["Round 2, category 1 has no name"]);
    expect(errorsAfter((b) => delete b.rounds[0].name)).toEqual(["Round 1 has no name"]);
    expect(errorsAfter((b) => (b.title = 7))).toEqual(["The board: the title must be text"]);
    expect(errorsAfter((b) => delete b.final.clue)).toEqual(["The final clue has no clue text"]);
  });

  test.each([0, -100, 1.5, "200", NaN])("rejects a clue value of %p", (value) => {
    expect(errorsAfter((b) => (b.rounds[0].categories[0].clues[0].value = value))).toEqual([
      "Round 1, category 1, clue 1: the value must be a whole number above 0",
    ]);
  });

  test("reports missing values and bad wager flags", () => {
    expect(
      errorsAfter((b) => {
        delete b.rounds[0].categories[0].clues[0].value;
        b.rounds[0].categories[0].clues[1].wager = "yes";
      }),
    ).toEqual(["Round 1, category 1, clue 1 has no value", 'Round 1, category 1, clue 2: "wager" must be true or false']);
  });

  test("limits the grid to 6 categories of 5 clues, and allows neither to be empty", () => {
    expect(
      errorsAfter((b) => {
        const [category] = b.rounds[0].categories;
        b.rounds[0].categories = Array.from({ length: 7 }, () => category);
        b.rounds[1].categories[0].clues = [];
      }),
    ).toEqual(["Round 1 has 7 categories (the most is 6)", "Round 2, category 1 has no clues"]);
    expect(
      errorsAfter((b) => {
        const { clues } = b.rounds[1].categories[0];
        clues.push(clues[0], clues[0], clues[0]);
      }),
    ).toEqual(["Round 2, category 1 has 6 clues (the most is 5)"]);
    expect(errorsAfter((b) => (b.rounds = []))).toEqual(["The board has no rounds"]);
  });

  test("survives entries of the wrong shape", () => {
    expect(
      errorsAfter((b) => {
        b.rounds[0] = null;
        b.rounds[1].categories[0].clues[2] = "clue";
        b.final = [];
      }),
    ).toEqual(["Round 1 isn't written correctly", "Round 2, category 1, clue 3 isn't written correctly", "The final clue isn't written correctly"]);
  });

  test.each([[null], [[]], ["board"], [3]])("%p isn't a board", (data) => {
    expect(validateBoard(data)).toEqual({ ok: false, errors: ["This isn't a Buzzworthy board."] });
  });

  test("checks the version first", () => {
    expect(errorsAfter((b) => (b.version = 2))).toEqual(["This board needs a newer version of Buzzworthy (board version 2)."]);
    expect(errorsAfter((b) => delete b.version)).toEqual(["This isn't a Buzzworthy board: its version should be 1."]);
  });
});

describe("parseBoardFile", () => {
  test("reads a board file", () => {
    expect(parseBoardFile(JSON.stringify(sample()))).toEqual({ ok: true, board: sample() });
  });

  test("explains a file that isn't JSON", () => {
    expect(parseBoardFile("{")).toEqual({ ok: false, errors: ["This file isn't valid JSON, so it can't be a Buzzworthy board."] });
  });
});
