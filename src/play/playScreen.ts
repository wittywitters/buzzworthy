// The phone: type a room code (unless the link had one), then a name, then you're in.
// Once the host shows a clue, it's a buzzer.

import type { App } from "../app";
import { el, errorLine, heading, limitLength, type Screen, section } from "../dom";
import { NAME_MAX, parseName } from "../net/protocol";
import { parseRoomCode, ROOM_CODE_LENGTH } from "../net/roomCode";
import { problemText } from "../problems";
import { replaceRoute } from "../router";
import { type BuzzerView, buzzerView } from "./buzzer";
import { loadPlayer, savePlayer } from "./player";
import { PhoneSession, type SessionStatus } from "./session";

/** `room` is whatever the link said, if anything. */
export function playScreen(app: App, room = ""): Screen {
  const code = parseRoomCode(room);
  return code ? joinScreen(app, code) : codeScreen(room.trim());
}

const BAD_CODE = `Room codes are ${ROOM_CODE_LENGTH} letters, and never use I, L or O. Check the code on the TV.`;

function codeScreen(typed: string): Screen {
  const input = el("input", {
    className: "box box-code",
    id: "code",
    value: typed,
    autocapitalize: "characters",
    autocomplete: "off",
    spellcheck: false,
    enterKeyHint: "next",
  });
  limitLength(input, ROOM_CODE_LENGTH);
  return {
    element: section(
      "play",
      heading("Join a game"),
      form({
        label: "Room code",
        input,
        button: "Next",
        error: typed ? BAD_CODE : undefined,
        submit(value) {
          const code = parseRoomCode(value);
          if (!code) return BAD_CODE;
          // Shows this screen again, now with a room.
          replaceRoute("/play", { room: code });
        },
      }),
    ),
  };
}

function joinScreen(app: App, code: string): Screen {
  const player = loadPlayer(app.store);
  let session: PhoneSession | null = null;
  /** Set while the buzzer is on screen. */
  let buzzer: BuzzerView | null = null;
  const element = section("play");

  function showForm(error?: string): void {
    const input = el("input", {
      className: "box",
      id: "name",
      value: player.name,
      autocomplete: "off",
      spellcheck: false,
      enterKeyHint: "go",
    });
    limitLength(input, NAME_MAX);
    element.replaceChildren(
      heading(`Room ${code}`),
      form({
        label: "Your name",
        input,
        button: "Join",
        error,
        submit(value) {
          const name = parseName(value);
          if (!name) return `Type a name, up to ${NAME_MAX} characters.`;
          player.name = name;
          savePlayer(app.store, player);
          join();
        },
      }),
      el("button", { className: "link", type: "button", onclick: () => replaceRoute("/play") }, "Use a different code"),
    );
  }

  function join(): void {
    element.replaceChildren(heading(`Room ${code}`), el("p", { className: "tag", role: "status" }, "Joining…"));
    session = new PhoneSession({ open: app.open, code, player, onStatus: showStatus });
  }

  function showStatus(status: SessionStatus): void {
    if (status.is === "joined" && status.state && status.state.phase !== "lobby") {
      if (!buzzer) {
        buzzer = buzzerView(player.id, () => session?.buzz());
        element.replaceChildren(buzzer.element);
      }
      return buzzer.update(status.name, status.state);
    }
    buzzer = null;
    if (status.is === "ended") return showForm(problemText(status.why, code));
    if (status.is !== "joined") return;
    element.replaceChildren(
      heading("You're in"),
      el("p", { className: "joined-name" }, status.name),
      el("p", { className: "muted" }, `Room ${code}. Watch the TV: the host starts the game.`),
    );
  }

  showForm();
  return { element, dispose: () => session?.leave() };
}

interface FormOptions {
  label: string;
  input: HTMLInputElement;
  button: string;
  error?: string;
  /** Returns what's wrong with the value, or nothing when it was used. */
  submit: (value: string) => string | void;
}

/** One labelled box and a button. */
function form({ label, input, button, error, submit }: FormOptions): HTMLElement {
  const problem = el("div", {}, ...(error ? [errorLine(error)] : []));
  return el(
    "form",
    {
      className: "form",
      noValidate: true,
      onsubmit(event) {
        event.preventDefault();
        const wrong = submit(input.value);
        if (!wrong) return;
        problem.replaceChildren(errorLine(wrong));
        input.focus();
      },
    },
    el("label", { className: "label", htmlFor: input.id }, label),
    input,
    problem,
    el("button", { className: "btn btn-red", type: "submit" }, button),
  );
}
