# Buzzworthy

An answer-first quiz party game. The host's computer shows the board; everyone else joins from their phone by scanning a QR code, and their phone becomes a buzzer. Build your own boards and play them with friends.

- **Free to run:** a static site on GitHub Pages. Phones talk to the host's browser directly over WebRTC, with no game server.
- **Play:** https://wittywitters.github.io/buzzworthy/ (once the first version ships)

See [docs/DESIGN.md](docs/DESIGN.md) for how it works.

## Develop

Needs [Bun](https://bun.sh) 1.4.5 (`winget install Oven-sh.Bun`). No Node.js.

```sh
bun install          # install dependencies
bun run dev          # dev server at http://localhost:5173/buzzworthy/
bun run check        # typecheck, unit tests, production build
```

Pushing to `main` deploys `dist/` to GitHub Pages.
