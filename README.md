# Buzzworthy

An answer-first quiz party game. The host's computer shows the board; everyone else joins from their phone by scanning a QR code, and their phone becomes a buzzer. Build your own boards and play them with friends.

- **Free to run:** a static site on GitHub Pages. Phones talk to the host's browser directly over WebRTC, with no game server. Where they can't, an optional Cloudflare relay passes messages on: [docs/RELAY.md](docs/RELAY.md) has the setup steps.
- **Play:** https://wittywitters.github.io/buzzworthy/ (once the first version ships)

See [docs/DESIGN.md](docs/DESIGN.md) for how it works.

## Develop

Needs [Bun](https://bun.sh) 1.4.5 (`winget install Oven-sh.Bun`). No Node.js.

```sh
bun install          # install dependencies
bun run dev          # dev server at http://localhost:5173/buzzworthy/
bun run check        # typecheck, unit tests, production build
bun run e2e          # browser tests, with a local PeerServer
bun run smoke        # by hand: a phone joins a host through the real public broker
```

Before the first `bun run e2e`, install its browser with `bun x playwright install chromium`.

The PeerJS broker can be changed with `VITE_PEER_HOST`, `VITE_PEER_PORT`, `VITE_PEER_PATH` and `VITE_PEER_SECURE` (`false` for plain http) when building or running the dev server. Without them the site uses the free public one.

The relay helper's address goes in `VITE_ICE_URL`. Without it the site makes direct connections only. The helper is `worker/relay.js`, a Cloudflare Worker that is pasted into Cloudflare's dashboard by hand.

Screens: `src/host/` (the lobby and the clue on the TV) and `src/play/` (joining and the buzzer on the phone). Each keeps its network side (`room.ts`, `session.ts`) apart from what it shows. A phone can only join a dev server it can reach, so to try one, run `bun run dev --host` and open the network address on both.

Shared pieces: `src/net/` (messages, transport, room codes), `src/boards/schema.ts` (board files, clue IDs), `src/game/` (the rules for a clue, and the game's phases) and `src/storage.ts`. Unit tests use `MemoryNetwork` from `src/net/memoryTransport.ts` in place of PeerJS.

Pushing to `main` deploys `dist/` to GitHub Pages.
