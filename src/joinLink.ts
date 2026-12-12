import { buildHash } from "./router";

/** The link in the QR code. `siteUrl` is the site's address, ending in a slash. */
export function joinUrl(siteUrl: string, code: string): string {
  return siteUrl + buildHash("/play", { room: code });
}

/** The site's address as people would type it, like "wittywitters.github.io/buzzworthy". */
export function shortAddress(siteUrl: string): string {
  return siteUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "");
}
