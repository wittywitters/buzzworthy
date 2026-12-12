// Room codes: the 4 letters players type, and the host's peer ID made from them.

/** 23 letters. I, L and O are left out because they look like 1 and 0. */
export const ROOM_CODE_LETTERS = "ABCDEFGHJKMNPQRSTUVWXYZ";
export const ROOM_CODE_LENGTH = 4;

/** Keeps our IDs apart from other apps on the shared broker. "v1" lets the protocol change later. */
const HOST_ID_PREFIX = "buzzworthy-v1-";

/** A new random room code. */
export function createRoomCode(): string {
  // Bytes past the last whole multiple of 23 are skipped, so every letter is equally likely.
  const limit = 256 - (256 % ROOM_CODE_LETTERS.length);
  let code = "";
  while (code.length < ROOM_CODE_LENGTH) {
    const [byte] = crypto.getRandomValues(new Uint8Array(1));
    if (byte !== undefined && byte < limit) code += ROOM_CODE_LETTERS[byte % ROOM_CODE_LETTERS.length];
  }
  return code;
}

/** Tidy up typed input: trimmed and uppercased. The result may still not be a valid code. */
export function normalizeRoomCode(input: string): string {
  return input.trim().toUpperCase();
}

/** The room code in some typed input, or null if it isn't one. */
export function parseRoomCode(input: string): string | null {
  const code = normalizeRoomCode(input);
  if (code.length !== ROOM_CODE_LENGTH) return null;
  return [...code].every((letter) => ROOM_CODE_LETTERS.includes(letter)) ? code : null;
}

/** The peer ID a room's host registers with the broker, and phones connect to. */
export function hostPeerId(code: string): string {
  return HOST_ID_PREFIX + code;
}
