# Buzzworthy design

Buzzworthy is a party quiz game. One computer (the **host**) shows a board of clues on a TV or laptop. Players join from their phones by scanning a QR code or typing a 4-letter room code, and each phone becomes a buzzer. Clues are written as answers, and players reply with the matching question.

The rule that shapes everything here: **it costs nothing to run.** No paid servers, no paid hosting, no accounts for players or hosts. The one account is the owner's own Cloudflare one, for the optional relay.

## How it fits together

```
 ┌──────────────── GitHub Pages (static files, free) ────────────────┐
 │   https://wittywitters.github.io/buzzworthy/                      │
 │     #/host     host screen: lobby, board, clue, scores            │
 │     #/play     phone screen: join, buzzer, wager entry            │
 │     #/edit     board editor                                       │
 └───────────────────────────────────────────────────────────────────┘
        ▲ loads page                         ▲ loads page
        │                                    │
  ┌─────┴──────┐   WebRTC data channels   ┌──┴───────────┐
  │ Host tab   │◀────────────────────────▶│ Phone tab × N │
  │ (authority)│   (direct, peer-to-peer)  └──┬───────────┘
  └─────┬──────┘                              │
        │  kept open all game: every join     │
        │  and every rejoin goes through it   │
        ▼                                     ▼
  PeerJS public broker (0.peerjs.com, free) ◀─┘

  With no direct way:  Host tab ◀──▶ Cloudflare TURN relay ◀──▶ Phone tab
  Both get a password for it from our Cloudflare Worker first.
```

- **Toolchain: Bun + TypeScript, no Node.** Bun 1.4.5 (pinned in `package.json` `packageManager` and in CI) is the package manager, script runner, typechecker (`bun check`) and unit-test runner (`bun test`). Vite 8 is the bundler and dev server, always run on the Bun runtime with `bun --bun vite` so it never falls back to Node. CI uses `oven-sh/setup-bun@v2` and has no `setup-node` step. Use `bun x`, not `bunx` (the Windows winget install of Bun has no `bunx.exe`).
- **Static site.** Vite + TypeScript build to plain files. A GitHub Actions workflow (`actions/configure-pages`, `actions/upload-pages-artifact`, `actions/deploy-pages`; permissions `pages: write`, `id-token: write`) deploys `dist/` to GitHub Pages on every push to `main`. The repo is public and Pages is already set to deploy from Actions. The site lives under `/buzzworthy/`, so Vite's `base` is `/buzzworthy/` and every asset, link and QR URL is built from `import.meta.env.BASE_URL`.
- **Routing.** Hash routes (`#/host`, `#/play`, `#/play?room=ABCD`, `#/edit`) so GitHub Pages never needs server-side rewrites. The query sits *inside* the hash, so the router parses params from `location.hash`, never `location.search`. In-game route changes use `history.replaceState` so a back swipe can't leave the game.
- **The host is the server.** The host tab holds all game state and makes every decision: who buzzed first, too-early lockouts, scores, which clue is open. Phones only send intents ("buzz", "wager 400") and render what the host tells them.

## Networking

- **Library.** [PeerJS](https://peerjs.com) 1.5.5 wraps WebRTC. All PeerJS use sits behind one `Transport` interface (`src/net/transport.ts`) so game code never imports PeerJS.
- **Broker.** The free public PeerJS broker introduces peers. It is needed for the **whole game**, not just setup: every new join and every phone rejoin (which on iOS happens on every screen lock) goes through it. The broker URL is a config value (`VITE_PEER_HOST`, `VITE_PEER_PORT`, `VITE_PEER_PATH`, `VITE_PEER_SECURE`) so we can switch to our own free PeerServer, and tests use a local one.
- **ICE servers, set explicitly.** We pass `config.iceServers` ourselves instead of relying on PeerJS defaults, so a library update can't change behaviour silently. They are Google STUN, plus the relay below when it's set up. When neither direct nor relay works, the phone says so plainly.
- **Relay.** Direct connections fail for some phones, even on the host's own Wi-Fi, so the fallback is [Cloudflare's TURN service](https://developers.cloudflare.com/realtime/turn/), free for the first 1,000 GB a month. PeerJS's own free relay isn't an option: its servers have no DNS addresses any more.
  - **Passwords.** Cloudflare's key has to stay on a server, so a small Cloudflare Worker (`worker/relay.js`) holds it and answers a `GET` with `{ iceServers }` for `RTCPeerConnection`. Each password lasts 8 hours, because the host keeps the one it got when the room opened for the whole game.
  - **Who may ask.** The Worker answers only the site's origin, and localhost for development. That stops other websites, but a program can fake the Origin header, get a password and use the relay until it expires. So the life stays short: never over 12 hours.
  - **In the site.** `src/net/iceServers.ts` asks the address in `VITE_ICE_URL` each time a host or phone is about to open its Peer. If that is unset, takes over 3 s, fails or makes no sense, the game carries on with STUN only. The reply is checked strictly, because `RTCPeerConnection` throws on a single bad entry.
  - **Setup.** The Worker is one plain file that the owner pastes into Cloudflare's dashboard ([RELAY.md](RELAY.md)). Nothing in this repo deploys it. The deploy workflow passes the repository variable `VITE_ICE_URL` to the build.
- **Connections.** Phones always call `peer.connect(hostId, { reliable: true, serialization: 'json' })`. PeerJS defaults to *unordered* channels and binarypack, and our "full state on every change" model needs ordered JSON. The host hangs up on any caller that doesn't ask for both.
- **Timeouts.** PeerJS has none of its own, so we add them:
  - Relay password > 3 s → carry on with STUN only
  - Peer open > 10 s after that → "Can't reach the matchmaking server. Check your internet and try again."
  - Phone data connection open > 12 s, or no `welcome` within 12 s of it opening → "Couldn't reach the host. Try again. If it still doesn't work, switch your phone between Wi-Fi and mobile data."
  - `peer-unavailable` → "Room ABCD not found. Check the code on the TV."
- **Staying registered.** The host listens for `peer.on('disconnected')` and calls `peer.reconnect()` with backoff. While disconnected it shows "New players can't join right now" (players already connected keep playing). A closed DataConnection is gone: rejoining always opens a new one, and creates a new Peer if the old one was destroyed.

## Rooms and joining

- **Room code:** 4 letters from `ABCDEFGHJKMNPQRSTUVWXYZ` (23 letters, no I, L or O). Typed codes are trimmed and uppercased before use.
- **Host peer ID:** `buzzworthy-v1-<CODE>`. The prefix avoids clashes in the broker's shared namespace, and `v1` lets the protocol change later.
- **Host token.** When a room is created, the host makes a random token and saves `{code, token}` in localStorage. It always creates its Peer with `new Peer(id, { token })`. The broker lets a client with the same token re-attach to an ID whose old socket hasn't timed out yet (up to ~90 s), which is exactly the host-reload case.
- **ID taken:**
  - *New room:* pick a new code and try again, up to 10 codes.
  - *Resuming a room:* never switch codes silently. Show "Reclaiming room ABCD…" and retry the same ID with backoff for up to 90 s (each retry is a new Peer, since `unavailable-id` destroys it). Only then offer "Start a new room". With PeerServer 1.0.2 (not checked on the public broker), a broker that still holds the old session accepts the token but never says so, so the first try times out. Giving up closes that socket, which frees the ID for the next try.
- **Joining:** the TV shows a QR code (`qrcode` package) for `<origin><BASE_URL>#/play?room=ABCD`, plus the short site address and the code in big letters. `#/play` with no room shows a 4-letter code box, for people who'd rather type.
- **Rooms aren't private.** Codes are guessable and the namespace is public. The host validates every message and ignores anything that doesn't parse. The host can remove a player from the lobby, which frees their seat. They're told, and may join again: removing is mostly for a wrong name or a phone that's gone, and a ban by `playerId` is easy to get around.
- **Players:** at most 12. Names are 1–16 characters, trimmed. A duplicate name gets a number added ("Sam 2"), ignoring capitals, and a long name is cut so the number fits. A player who drops keeps their seat, so they still count towards the 12 until the host removes them.
- **Player identity:** on first join a phone makes a random `playerId` and keeps it with the name in storage. Rejoining with the same `playerId` gets the same seat and score back. If two tabs use the same `playerId`, the host keeps the newest connection and tells the old one `replaced`, which shows "Opened in another tab".
- **Storage wrapper.** All localStorage use goes through a wrapper with try/catch and an in-memory fallback (Safari private tabs lose storage when closed; storage can be blocked). Keys start with `buzzworthy:`, because all of an account's GitHub Pages sites share one origin.

## Staying connected (phones are unreliable)

iOS Safari suspends WebRTC and the broker socket when the screen locks or the user switches apps. So reconnecting is the normal path, not an edge case.

- **Wake lock.** If `navigator.wakeLock` exists, the phone first requests it inside the Join tap handler. It requests again on `visibilitychange` only when `visibilityState === 'visible'`, and catches every rejection. When no lock is held, the phone shows one line: "Keep your screen on. If it keeps disconnecting, turn off Auto-Lock."
- **Coming back to the page.** On `visibilitychange` to visible, the phone disables the buzzer ("Reconnecting…") and sends `ping`. If no `pong` arrives within 1.5 s, it tears down and rejoins. The buzzer is re-enabled only after a fresh `welcome` or `state`. This stops buzzes going into a channel that says "open" but is dead.
- **Auto-rejoin.** When the channel closes, the phone reconnects its Peer to the broker (or makes a new one), opens a new connection with backoff (0.5 s, 1 s, 2 s, then every 4 s), and sends `hello {playerId, name}`. The host restores the seat. Disconnected players show greyed out on the host, never removed.
- **Heartbeat.** Host and phones ping every 5 s. Missing 3 marks a peer disconnected. The interval and miss count are configurable so tests can use short values.
- **Host refresh.** The host saves the room (code, token, roster with scores) and, once game flow exists, the full game state to storage after every change. On reload it offers "Resume game ABCD". Phones rejoin on their own without rescanning.

## Message protocol

Every message is JSON with a `type` and a protocol version `v: 1`. Types and a validating parser live in `src/net/protocol.ts`, shared by host and phone. Anything that fails to parse is dropped.

Phone → host: `hello {playerId, name}`, `buzz {clueId}`, `wager {clueId, amount}`, `response {clueId, text}`, `ping`, `pong`.

Host → phone: `welcome {playerId, name, seat, score}`, `state {seq, phase, clueId?, buzzersOpen, lockedOutUntil?, yourScore, answeringId?, alreadyTried?, wager?, respond?}`, `buzzResult {winnerId}`, `replaced`, `kicked`, `full`, `ping`, `pong`.

`welcome.name` is the name the host uses, which can differ from the one the phone sent ("Sam 2"). `full` answers a `hello` when all 12 seats are taken, and the host then hangs up.

The optional `state` fields say what this one phone should show:

- `answeringId`: the `playerId` of whoever is replying. If it's the phone's own, it shows "You're up".
- `alreadyTried`: this player has tried the current clue and can't buzz again.
- `wager {category, max}`: ask for a wager from 0 to `max`.
- `respond {category, msLeft}`: take a typed reply. It carries a duration because phone and host clocks can differ by minutes.
- `lockedOutUntil`: this player is locked out for as long as the field is there. The host sends a new `state` without it when the lockout ends. It's on the host's clock, so the phone never compares it with its own.

`ping` and `pong` go both ways, because host and phones each check on the other. Messages must stay under 16 kB, PeerJS's limit for JSON, so a whole board never goes to a phone.

`state.seq` goes up by one with every change. A phone ignores any `state` with a `seq` lower than the last one it applied. The host sends each phone the full `state` it needs on every change, so a phone that missed messages is correct after one update. It also sends one right after every `welcome`, so a phone that joins or comes back in the middle of a clue can play on. A `welcome` starts the phone's count again, because a restarted host counts from the beginning.

### Phases

`lobby` → `board` (picking a clue) → `clue` (clue shown, buzzers closed) → `open` (buzzers open) → `answering` (one player has buzzed) → back to `clue`/`open` after an incorrect reply, or `board` after a correct one or when the host skips. Wager clues add `wager` before `clue`. The final round adds `finalWager` → `finalClue` → `finalReveal`. The game ends in `ended`.

## Buzzing and fairness

- The host reads the clue aloud, then presses **Open buzzers**.
- **The host decides "too early".** A buzz that arrives while buzzers are closed puts that player in a 0.5 s lockout, which is kept in the arbitration module and sent as `state.lockedOutUntil`. The phone may show "Too early" at once, but the host's record is what counts. So a phone also sends `buzz` while it thinks the buzzers are closed. Another early buzz that arrives during the lockout starts the 0.5 s over, though a phone stops sending once it knows it is locked out. A lockout that is still running when they open runs to its end.
- The **first valid `buzz` to arrive** after opening wins. Every other phone is told immediately and locks. A buzz that loses the race isn't "too early": it's dropped, with no lockout.
- The host marks the reply **Correct** (adds the clue value) or **Incorrect** (subtracts it and reopens buzzers for players who haven't tried this clue). The host can also **Skip**, which closes the clue with no score change. If everyone has tried, the TV says so and the host skips. If the player who is replying is removed, the buzzers open again with no score change.
- The right reply appears on the TV only once the clue is over, because players can see that screen too.
- **Who picks next:** the last player to answer correctly is "in control" and is highlighted on the TV. The host clicks the clue they call out. At the start, the host picks.
- **Buzz input.** The buzz fires on `pointerdown`, not `click`, to avoid iOS's tap delay and so a firm press isn't slower than a quick tap. The buzzer has `touch-action: none`, `user-select: none` and `-webkit-touch-callout: none`.
- Arrival order is fair enough on one Wi-Fi network (a few ms of jitter). Clock-sync fairness is a possible later improvement, not v1.
- **Arbitration, lockouts, the tried-set and score changes are one pure module** (`src/game/clue.ts`) with no network or DOM code, so they're unit-tested directly.

## Wagers

- **Hidden-wager clue** (`wager: true`): only the player in control plays it. Their phone asks for a wager before the clue is shown. Allowed: 0 up to the larger of their score and the highest clue value in the round. Correct adds the wager, incorrect subtracts it. Nobody else may buzz.
- **Final wager round:** every player with a score above 0 plays. Each phone shows the category and asks for a wager from 0 to their score. Then the clue appears on the TV, and each phone types a reply (`response`) with 30 seconds to answer. The host reveals and judges each reply in order from lowest to highest score.
- Wager and response rules live in a pure module (`src/game/wager.ts`) with unit tests.

## Boards

- A board is a JSON file: `{ version: 1, title, rounds: [{ name, categories: [{ name, clues: [{ value, clue, response, wager? }] }] }], final?: { category, clue, response } }`. Up to 6 categories × 5 clues per round, any number of rounds (usually 2).
- **Clue IDs** are derived by position: `r{round}-c{category}-{row}` (zero-based), for example `r0-c2-4`. They're not stored in the file. The final clue has no grid position, so its ID is `final`.
- Types and a validator (`src/boards/schema.ts`) give clear errors for bad files ("Round 1, category 3, clue 2 has no response").
- The editor (`#/edit`) creates and edits boards, saves them in browser storage, calls `navigator.storage.persist()`, and imports or exports `.json` files. It says plainly that browser storage isn't a backup and keeps Export easy to find.
- The repo ships a few original sample boards in `public/boards/`. The host picks one, or a board from the editor, before starting.

## Look and feel

- The Buzzworthy identity: electric yellow (#ffd60a), buzzer red (#e63946), black, chunky display type (Rubik Mono One, self-hosted under the SIL Open Font License) with a mono accent. Colours and fonts are CSS variables from the first card on, so every screen uses them as it's built.
- The phone screen is almost entirely one big red buzzer.
- **Phone layout:** `100dvh` (not `100vh`), `viewport-fit=cover` with `env(safe-area-inset-*)` padding, `overscroll-behavior: none` on `html` and `body` (no pull-to-refresh mid-game), and inputs at least 16px so iOS doesn't zoom.
- **Sound:** made in code with the Web Audio API (no audio files to license). The host unlocks audio on the "Create room" click. Phones give visual feedback for every result, because sound can be muted and iOS has no vibration API.
- Use original styling and our own round names. Don't copy any TV show's board colours, fonts, sounds or terminology.

## Testing

- **Check command:** `bun install --frozen-lockfile && bun run check`, where `check` is `bun check && bun test && bun run build` (typecheck, unit tests, build). It never touches the public broker or Cloudflare, so it can't fail because of someone else's server.
- **Unit tests** run with `bun test`. DOM tests use happy-dom through a preload (`happydom.ts` calling `GlobalRegistrator.register()`, listed under `[test] preload` in `bunfig.toml`; Bun 1.4.5 ignores `[test] environment`). Fake timers use `jest.useFakeTimers()` / `jest.advanceTimersByTime()` from `bun:test` (there's no async variant in 1.4.5, so flush promises by hand). Globals like `navigator.wakeLock` are stubbed with `Object.defineProperty` and removed in `afterEach`. PeerJS is replaced with `mock.module()` or the in-memory transport, since happy-dom has no WebRTC. Use the docs shipped in `node_modules/bun-types/docs`: the live bun.sh docs describe features newer than 1.4.5.
- Tests cover the router and hash params, room codes, the storage wrapper, protocol parsing, board validation, clue arbitration and scoring, wagers, heartbeat timing (fake timers against an in-memory transport), and wake-lock requests (stubbed `navigator.wakeLock`).
- **End-to-end tests** (Playwright 1.65.1 or later, `bun run e2e` = `bun x --bun playwright test`; always pass `--bun`, or the CLI's shebang picks up any Node on the PATH, such as the one preinstalled on GitHub's runners) start a **local PeerServer** (the `peer` package, run with `bun`) on localhost and the Vite dev server pointed at it. Give every test unique peer IDs so parallel workers don't collide. One host page and several phone pages run in separate browser contexts, so each has its own storage and `playerId`. This exercises the real PeerJS transport with no internet. `e2e/relay.e2e.ts` runs the real Worker code with Cloudflare faked; every other test runs with `VITE_ICE_URL` empty. CI runs `check` and `e2e` on every push, and a deploy waits for both. Test files are named `e2e/*.e2e.ts`, because `bun test` would also run `*.spec.ts` and `*.test.ts`.
- **Smoke test** (`bun run smoke`, manual only, not in CI): one host and one phone against the real public broker, and a room that doesn't exist. It has its own config, `playwright.smoke.config.ts`, and its tests are named `e2e/*.smoke.ts`. The 'Phone reconnects and host resume' card adds a host reload that reclaims the room with its token.
- The in-memory `Transport` fake is for unit tests only, where host and phone run in one process.

## Out of scope for v1

A TURN server we run ourselves, accounts, cloud-saved boards, spectators, more than 12 players, native apps, clock-synced buzz fairness.

## Prerequisite on the dev computer

Bun 1.4.5 must be installed on any computer that builds or runs checks (for example `winget install Oven-sh.Bun`). Node.js is not needed and isn't used. Chromium for e2e tests installs with `bun x playwright install chromium`.
