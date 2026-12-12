import { describe, expect, test } from "bun:test";
import { MAX_PLAYERS, parseName } from "../net/protocol";
import { Roster } from "./roster";

const names = (roster: Roster) => roster.players.map((player) => player.name);

/** A roster with one player per name, with the IDs p0, p1 and so on. */
function rosterOf(...players: string[]): Roster {
  const roster = new Roster();
  players.forEach((name, i) => roster.join(`p${i}`, name));
  return roster;
}

describe("seats", () => {
  test("are given in order, and a new player starts on 0", () => {
    const roster = rosterOf("Sam", "Ana");
    expect(roster.players).toMatchObject([
      { id: "p0", name: "Sam", seat: 0, score: 0, connected: true },
      { id: "p1", name: "Ana", seat: 1, score: 0, connected: true },
    ]);
  });

  test("12 players fit and a 13th doesn't, unless they already have a seat", () => {
    const roster = new Roster();
    for (let i = 0; i < 12; i++) expect(roster.join(`p${i}`, `Player ${i}`)).not.toBeNull();
    expect(MAX_PLAYERS).toBe(12);
    expect(roster.join("late", "Late")).toBeNull();
    expect(roster.players).toHaveLength(12);

    roster.disconnect("p3");
    expect(roster.join("late", "Late")).toBeNull();
    expect(roster.join("p3", "Player 3")).toMatchObject({ seat: 3, connected: true });
  });

  test("a removed player's seat goes to the next one in", () => {
    const roster = rosterOf("Sam", "Ana", "Bo");
    roster.remove("p1");
    expect(names(roster)).toEqual(["Sam", "Bo"]);
    expect(roster.join("p9", "Cy")).toMatchObject({ seat: 1 });
    expect(names(roster)).toEqual(["Sam", "Cy", "Bo"]);
  });

  test("a disconnected player keeps their place", () => {
    const roster = rosterOf("Sam", "Ana");
    roster.disconnect("p0");
    expect(roster.players[0]).toMatchObject({ name: "Sam", seat: 0, connected: false });
  });
});

describe("names", () => {
  test("a duplicate gets the next free number", () => {
    expect(names(rosterOf("Sam", "Sam", "Sam"))).toEqual(["Sam", "Sam 2", "Sam 3"]);
    expect(names(rosterOf("Sam 2", "Sam", "Sam"))).toEqual(["Sam 2", "Sam", "Sam 3"]);
  });

  test("capitals don't make a name different", () => {
    expect(names(rosterOf("Sam", "SAM"))).toEqual(["Sam", "SAM 2"]);
  });

  test("a numbered name still fits in 16 characters", () => {
    const long = "Bartholomew Jone";
    expect(names(rosterOf(long, long))).toEqual([long, "Bartholomew Jo 2"]);
    const bees = "🐝".repeat(16);
    const many = names(rosterOf(...Array<string>(12).fill(bees)));
    expect(new Set(many).size).toBe(12);
    for (const name of many) expect(parseName(name)).toBe(name);
  });

  test("someone coming back keeps the name they had, even when the number isn't needed any more", () => {
    const roster = rosterOf("Sam", "Sam");
    roster.remove("p0");
    expect(roster.join("p1", "Sam")).toMatchObject({ name: "Sam 2", seat: 1 });
    expect(roster.join("p1", "Sam 2")).toMatchObject({ name: "Sam 2", seat: 1 });
  });

  test("someone coming back can change their name", () => {
    const roster = rosterOf("Sam", "Ana");
    expect(roster.join("p1", "Anna")).toMatchObject({ name: "Anna", seat: 1 });
    expect(roster.join("p1", "Sam")).toMatchObject({ name: "Sam 2", seat: 1 });
    expect(roster.players).toHaveLength(2);
  });
});

describe("scores", () => {
  test("go up and down, below zero too, and survive dropping out", () => {
    const roster = rosterOf("Sam", "Ana");
    roster.addScore("p1", 200);
    roster.addScore("p0", -400);
    roster.disconnect("p1");
    roster.join("p1", "Ana");
    expect(roster.players.map((player) => player.score)).toEqual([-400, 200]);
  });

  test("someone who isn't there is ignored", () => {
    const roster = rosterOf("Sam");
    roster.addScore("p9", 200);
    expect(roster.players).toMatchObject([{ id: "p0", score: 0 }]);
  });
});
