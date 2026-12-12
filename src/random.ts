/** 32 random hex digits. Unlike crypto.randomUUID, this also works on plain http pages. */
export function randomHex(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
