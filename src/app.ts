import type { OpenTransport } from "./net/transport";
import type { Store } from "./storage";

/** What screens need from outside. Tests pass fakes. */
export interface App {
  open: OpenTransport;
  store: Store;
  /** The site's address, ending in a slash. */
  siteUrl: string;
}
