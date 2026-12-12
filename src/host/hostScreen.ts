// The host's lobby, shown on the TV: "Create room", then how to join and who is in.

import { toString as qrToString } from "qrcode";
import type { App } from "../app";
import { el, errorLine, heading, type Screen, section } from "../dom";
import { joinUrl, shortAddress } from "../joinLink";
import { MAX_PLAYERS } from "../net/protocol";
import { problemFrom, problemText } from "../problems";
import { createRoom, type HostRoom } from "./room";

export function hostScreen(app: App): Screen {
  let room: HostRoom | null = null;
  let gone = false;
  const element = section("host");

  function showStart(error?: string): void {
    element.replaceChildren(
      heading("Host a game"),
      el("p", { className: "tag" }, "Put this page on your TV or laptop, and keep it open while you play."),
      ...(error ? [errorLine(error)] : []),
      el("button", { className: "btn", type: "button", onclick: create }, error ? "Try again" : "Create room"),
    );
  }

  function create(): void {
    element.replaceChildren(heading("Host a game"), el("p", { className: "tag", role: "status" }, "Creating your room…"));
    createRoom(app).then(
      (created) => {
        // Moved to another screen meanwhile.
        if (gone) return created.close();
        room = created;
        element.replaceChildren(lobby(created, app.siteUrl));
      },
      (error: unknown) => {
        if (!gone) showStart(problemText(problemFrom(error)));
      },
    );
  }

  showStart();
  return {
    element,
    dispose() {
      gone = true;
      room?.close();
    },
  };
}

function lobby(room: HostRoom, siteUrl: string): HTMLElement {
  const link = joinUrl(siteUrl, room.code);
  const qr = el("img", { className: "qr", alt: `QR code for joining room ${room.code}` });
  // The margin is the blank border scanners need.
  void qrToString(link, { type: "svg", margin: 4 }).then((svg) => {
    qr.src = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  });

  const count = el("span", { className: "count" });
  const list = el("ul", { className: "players" });
  const empty = el("p", { className: "muted" }, "No one yet. Scan the code to join.");

  function showPlayers(): void {
    const { players } = room;
    count.textContent = `${players.length} of ${MAX_PLAYERS}`;
    empty.hidden = players.length > 0;
    list.replaceChildren(
      ...players.map(({ id, name, connected }) => {
        const remove = el("button", { className: "remove", type: "button", onclick: () => room.kick(id) }, "Remove");
        remove.setAttribute("aria-label", `Remove ${name}`);
        return el(
          "li",
          { className: connected ? "player" : "player player-away" },
          el("span", { className: "player-name" }, name),
          ...(connected ? [] : [el("span", { className: "player-note" }, "Disconnected")]),
          remove,
        );
      }),
    );
  }

  room.onChange = showPlayers;
  showPlayers();

  return el(
    "div",
    { className: "lobby" },
    el(
      "div",
      { className: "join" },
      el("h1", { className: "join-title" }, "Scan to join"),
      qr,
      el("p", { className: "join-how" }, "or go to ", el("strong", {}, shortAddress(siteUrl)), " and join room"),
      el("p", { className: "code" }, room.code),
    ),
    el("div", { className: "roster" }, el("h2", { className: "roster-title" }, "Players ", count), empty, list),
  );
}
