// The TV while a clue is played: the clue, the host's buttons, who buzzed first, and the scores.

import { el } from "../dom";
import { hasTried } from "../game/clue";
import { TEST_CLUE, TEST_CLUE_ID } from "../game/testClue";
import type { HostRoom } from "./room";

export interface ClueView {
  element: HTMLElement;
  /** Call after every change to the room, while it has a clue. */
  update(): void;
}

export function clueView(room: HostRoom): ClueView {
  const value = el("p", { className: "clue-value" });
  const clueText = el("h1", { className: "clue-text" });
  const status = el("div", { className: "clue-status", role: "status" });
  const scores = el("ul", { className: "scores" });

  // Always in the same places, so a second click can't land on a button that has just moved there.
  const open = button("Open buzzers", "btn", () => room.openBuzzers());
  const correct = button("Correct", "btn", () => room.judge(true));
  const incorrect = button("Incorrect", "btn btn-red", () => room.judge(false));
  const skip = button("Skip", "btn btn-ghost", () => room.skip());
  const after = el(
    "div",
    { className: "clue-buttons" },
    button("Play it again", "btn btn-ghost", () => room.startClue(TEST_CLUE_ID, TEST_CLUE)),
    button("Back to lobby", "btn btn-ghost", () => room.backToLobby()),
  );

  function update(): void {
    const { clue, players } = room;
    if (!clue) return;
    const { phase, answeringId } = clue;
    value.textContent = String(clue.clue.value);
    clueText.textContent = clue.clue.clue;

    open.disabled = phase !== "clue";
    correct.disabled = incorrect.disabled = phase !== "answering";
    skip.disabled = phase === "done";
    after.classList.toggle("unseen", phase !== "done");

    const winner = players.find((player) => player.id === answeringId);
    if (winner) {
      status.replaceChildren(el("p", { className: "winner" }, winner.name), el("p", { className: "clue-note" }, "buzzed first"));
    } else if (phase === "done") {
      status.replaceChildren(el("p", { className: "clue-note" }, "The right reply"), el("p", { className: "response" }, clue.clue.response));
    } else {
      const here = players.filter((player) => player.connected);
      const note =
        phase === "clue"
          ? "Read the clue aloud, then open the buzzers."
          : here.length > 0 && here.every((player) => hasTried(clue, player.id))
            ? "Everyone has had a try. Press Skip to finish."
            : "Buzzers are open!";
      status.replaceChildren(el("p", { className: "clue-note" }, note));
    }

    scores.replaceChildren(
      ...players.map(({ id, name, score, connected }) =>
        el(
          "li",
          { className: `score${id === answeringId ? " score-up" : ""}${connected ? "" : " score-away"}` },
          el("span", { className: "score-name" }, name),
          el("span", { className: "score-points" }, String(score)),
        ),
      ),
    );
  }

  update();
  return {
    element: el(
      "div",
      { className: "clue" },
      el("p", { className: "clue-room" }, "Room ", el("strong", {}, room.code)),
      value,
      clueText,
      status,
      el("div", { className: "clue-buttons" }, open, correct, incorrect, skip),
      after,
      scores,
    ),
    update,
  };
}

const button = (label: string, className: string, onclick: () => void): HTMLButtonElement => el("button", { className, type: "button", onclick }, label);
