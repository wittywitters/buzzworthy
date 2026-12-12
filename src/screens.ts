import { normalizeRoomCode } from "./net/roomCode";
import { buildHash, type Route } from "./router";

// Placeholder screens. Later cards replace each one with the real screen.

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string; href?: string } = {},
  ...children: Node[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text) node.textContent = props.text;
  if (props.href && node instanceof HTMLAnchorElement) node.href = props.href;
  node.append(...children);
  return node;
}

function screen(name: string, title: string, ...body: Node[]): HTMLElement {
  const section = el("section", { className: `screen screen-${name}` }, el("h1", { className: "brand", text: title }), ...body);
  section.dataset.screen = name;
  return section;
}

function nav(): HTMLElement {
  return el(
    "nav",
    { className: "nav" },
    el("a", { className: "btn", text: "Host a game", href: buildHash("/host") }),
    el("a", { className: "btn btn-red", text: "Join a game", href: buildHash("/play") }),
    el("a", { className: "btn btn-ghost", text: "Edit boards", href: buildHash("/edit") }),
  );
}

export function renderScreen(route: Route): HTMLElement {
  switch (route.name) {
    case "home":
      return screen("home", "Buzzworthy", el("p", { className: "tag", text: "The answer-first party quiz." }), nav());
    case "host":
      return screen("host", "Host", el("p", { text: "The host screen is coming soon." }));
    case "play": {
      const room = normalizeRoomCode(route.params.room ?? "");
      return screen(
        "play",
        "Play",
        el("p", { text: room ? `Room ${room}` : "Enter a room code to join." }),
        el("p", { className: "muted", text: "The buzzer is coming soon." }),
      );
    }
    case "edit":
      return screen("edit", "Edit", el("p", { text: "The board editor is coming soon." }));
    case "notFound":
      return screen("not-found", "Not found", el("p", { text: `No page at ${route.path}.` }), nav());
  }
}
