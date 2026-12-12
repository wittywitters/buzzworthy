// The phone during a game: a strip with your name and score, and one big buzzer.

import { el } from "../dom";
import type { State } from "../net/protocol";

interface Look {
  /** Picks the colours in style.css. */
  look: "wait" | "open" | "early" | "locked" | "up";
  label: string;
  detail: string;
}

/** What the buzzer shows. `myId` is this phone's own player ID. */
export function buzzerLook(state: State, myId: string): Look {
  const { phase, answeringId, alreadyTried, lockedOutUntil } = state;
  if (answeringId === myId) return { look: "up", label: "You're up", detail: "Say your answer as a question" };
  if (answeringId !== undefined) return { look: "locked", label: "Locked", detail: "Someone else buzzed first" };
  if (alreadyTried) return { look: "locked", label: "Locked", detail: "You've had your try" };
  if (lockedOutUntil !== undefined) return { look: "early", label: "Too early", detail: "Locked for half a second" };
  if (phase === "open") return { look: "open", label: "Buzz!", detail: "Be the first" };
  if (phase === "clue") return { look: "wait", label: "Wait", detail: "Buzzers aren't open yet" };
  return { look: "wait", label: "Wait", detail: "Watch the TV" };
}

export interface BuzzerView {
  element: HTMLElement;
  update(name: string, state: State): void;
}

/** Made once and then updated: a press must never land on a button that has just been replaced. */
export function buzzerView(myId: string, onBuzz: () => void): BuzzerView {
  const name = el("span", { className: "me-name" });
  const score = el("span", { className: "me-score" });
  const label = el("span", { className: "buzzer-label" });
  const detail = el("span", { className: "buzzer-detail" });
  const button = el(
    "button",
    {
      className: "buzzer",
      type: "button",
      // Not click, which waits for the finger to lift.
      onpointerdown: onBuzz,
      // Keyboards make a click with no pointer behind it.
      onclick: (event) => {
        if (event.detail === 0) onBuzz();
      },
    },
    label,
    detail,
  );
  return {
    element: el("div", { className: "game" }, el("p", { className: "me" }, name, score), button),
    update(playerName, state) {
      const look = buzzerLook(state, myId);
      name.textContent = playerName;
      score.textContent = String(state.yourScore);
      button.dataset.look = look.look;
      label.textContent = look.label;
      detail.textContent = look.detail;
    },
  };
}
