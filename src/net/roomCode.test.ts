import { describe, expect, test } from "bun:test";
import { createRoomCode, hostPeerId, normalizeRoomCode, parseRoomCode, ROOM_CODE_LETTERS } from "./roomCode";

describe("room codes", () => {
  test("use the 23 unambiguous letters", () => {
    expect(ROOM_CODE_LETTERS).toBe("ABCDEFGHJKMNPQRSTUVWXYZ");
    for (const letter of "ILO") expect(ROOM_CODE_LETTERS).not.toContain(letter);
  });

  test("new codes are 4 of those letters, and every letter turns up", () => {
    const codes = Array.from({ length: 1000 }, createRoomCode);
    for (const code of codes) expect(code).toMatch(/^[ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/);
    expect(new Set(codes.join("")).size).toBe(23);
    expect(new Set(codes).size).toBeGreaterThan(950);
  });

  test("typed input is trimmed and uppercased", () => {
    expect(normalizeRoomCode("  abcd ")).toBe("ABCD");
    expect(parseRoomCode(" wxYz\n")).toBe("WXYZ");
  });

  test.each(["", "ABC", "ABCDE", "AB CD", "ABC1", "ABCI", "ABCL", "ABCO", "AB-D"])("%p is not a room code", (input) => {
    expect(parseRoomCode(input)).toBeNull();
  });

  test("the host's peer ID carries the prefix and protocol version", () => {
    expect(hostPeerId("ABCD")).toBe("buzzworthy-v1-ABCD");
  });
});
