// The broker for end-to-end tests. Playwright starts it (see playwright.config.ts).
import { PeerServer } from "peer";

PeerServer({
  host: "127.0.0.1",
  port: Number(process.env.E2E_PEER_PORT),
  path: "/",
  // How long an offer waits for a missing peer before "not found". 5 s by default.
  expire_timeout: 1_000,
});
