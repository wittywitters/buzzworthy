import { describe, expect, test } from "bun:test";
import { buzz, type ClueInPlay, hasTried, judge, lockedOutUntil, nextLockoutEnd, openBuzzers, removePlayer, skip, startClue } from "./clue";
import { TEST_CLUE, TEST_CLUE_ID } from "./testClue";

const T = 1_000_000;
const { value } = TEST_CLUE;
const closed = startClue(TEST_CLUE_ID, TEST_CLUE);
const open = openBuzzers(closed);
/** `playerId` has buzzed in and is replying. */
const answering = (playerId: string, from: ClueInPlay = open) => buzz(from, playerId, T);

test("a clue starts with the buzzers closed", () => {
  expect(closed).toEqual({ id: "r0-c0-0", clue: TEST_CLUE, phase: "clue", answeringId: null, tried: [], lockouts: [] });
  expect(open.phase).toBe("open");
});

describe("who buzzed first", () => {
  test("the first buzz to arrive wins", () => {
    expect(answering("ana")).toMatchObject({ phase: "answering", answeringId: "ana", tried: ["ana"] });
  });

  test("later ones change nothing, even at the same moment, and aren't locked out", () => {
    const won = answering("ana");
    expect(buzz(won, "sam", T)).toBe(won);
    expect(buzz(won, "ana", T)).toBe(won);
    expect(nextLockoutEnd(won, T)).toBeUndefined();
  });

  test("nothing happens once the clue is over", () => {
    const over = skip(open);
    expect(buzz(over, "ana", T)).toBe(over);
    expect(openBuzzers(over)).toBe(over);
  });

  test("the buzzers can't be opened over someone's reply", () => {
    const won = answering("ana");
    expect(openBuzzers(won)).toBe(won);
  });
});

describe("buzzing too early", () => {
  const early = buzz(closed, "ana", T);

  test("locks that player out for half a second", () => {
    expect(early).toMatchObject({ phase: "clue", answeringId: null, tried: [] });
    expect(lockedOutUntil(early, "ana", T)).toBe(T + 500);
    expect(lockedOutUntil(early, "ana", T + 499)).toBe(T + 500);
    expect(lockedOutUntil(early, "ana", T + 500)).toBeUndefined();
    expect(lockedOutUntil(early, "sam", T)).toBeUndefined();
  });

  test("still counts after the buzzers open: others can win meanwhile", () => {
    const opened = openBuzzers(early);
    expect(buzz(opened, "ana", T + 499)).toBe(opened);
    expect(buzz(opened, "sam", T + 499).answeringId).toBe("sam");
    expect(buzz(opened, "ana", T + 500).answeringId).toBe("ana");
  });

  test("buzzing again before the buzzers open starts the wait over", () => {
    const again = buzz(early, "ana", T + 300);
    expect(again.lockouts).toEqual([{ playerId: "ana", until: T + 800 }]);
  });

  test("buzzing again after they open doesn't", () => {
    const opened = openBuzzers(early);
    expect(lockedOutUntil(buzz(opened, "ana", T + 300), "ana", T + 300)).toBe(T + 500);
  });

  test("the next lockout to end is known, whatever order they came in", () => {
    const both = buzz(early, "sam", T + 100);
    expect(nextLockoutEnd(both, T + 100)).toBe(T + 500);
    expect(nextLockoutEnd(both, T + 500)).toBe(T + 600);
    expect(nextLockoutEnd(both, T + 600)).toBeUndefined();
  });
});

describe("correct", () => {
  test("adds the clue's value and ends the clue", () => {
    const { state, score } = judge(answering("ana"), true);
    expect(score).toEqual({ playerId: "ana", points: value });
    expect(state).toMatchObject({ phase: "done", answeringId: null });
  });
});

describe("incorrect", () => {
  const { state: reopened, score } = judge(answering("ana"), false);

  test("subtracts the clue's value and opens the buzzers again", () => {
    expect(score).toEqual({ playerId: "ana", points: -value });
    expect(reopened).toMatchObject({ phase: "open", answeringId: null });
  });

  test("whoever tried can't buzz again, and everyone else can", () => {
    expect(hasTried(reopened, "ana")).toBe(true);
    expect(hasTried(reopened, "sam")).toBe(false);
    expect(buzz(reopened, "ana", T)).toBe(reopened);
    expect(buzz(reopened, "sam", T)).toMatchObject({ phase: "answering", answeringId: "sam", tried: ["ana", "sam"] });
  });

  test("a new clue forgets who tried", () => {
    expect(hasTried(startClue(TEST_CLUE_ID, TEST_CLUE), "ana")).toBe(false);
  });
});

test.each([["clue", closed], ["open", open], ["done", skip(open)]] as const)("there is nobody to judge in phase %s", (_phase, state) => {
  for (const correct of [true, false]) expect(judge(state, correct)).toEqual({ state, score: null });
});

describe("skip", () => {
  test.each([["clue", closed], ["open", open], ["answering", answering("ana")]] as const)("ends the clue from phase %s", (_phase, state) => {
    expect(skip(state)).toMatchObject({ phase: "done", answeringId: null });
  });

  test("leaves nobody to score", () => {
    expect(judge(skip(answering("ana")), true).score).toBeNull();
  });
});

describe("a player is removed", () => {
  test("while replying: the buzzers open, and coming back doesn't give a second try", () => {
    const state = removePlayer(answering("ana"), "ana");
    expect(state).toMatchObject({ phase: "open", answeringId: null });
    expect(buzz(state, "ana", T)).toBe(state);
  });

  test("otherwise: nothing changes", () => {
    const won = answering("ana");
    expect(removePlayer(won, "sam")).toBe(won);
    expect(removePlayer(open, "sam")).toBe(open);
  });
});
