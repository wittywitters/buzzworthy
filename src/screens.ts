import type { App } from "./app";
import { el, heading, type Screen, section } from "./dom";
import { hostScreen } from "./host/hostScreen";
import { playScreen } from "./play/playScreen";
import { buildHash, type Route } from "./router";

function nav(): HTMLElement {
  return el(
    "nav",
    { className: "nav" },
    el("a", { className: "btn", href: buildHash("/host") }, "Host a game"),
    el("a", { className: "btn btn-red", href: buildHash("/play") }, "Join a game"),
    el("a", { className: "btn btn-ghost", href: buildHash("/edit") }, "Edit boards"),
  );
}

/** Make the screen for a route. Call its `dispose` before showing another. */
export function createScreen(route: Route, app: App): Screen {
  switch (route.name) {
    case "home":
      return { element: section("home", heading("Buzzworthy"), el("p", { className: "tag" }, "The answer-first party quiz."), nav()) };
    case "host":
      return hostScreen(app);
    case "play":
      return playScreen(app, route.params.room);
    case "edit":
      return { element: section("edit", heading("Edit"), el("p", {}, "The board editor is coming soon.")) };
    case "notFound":
      return { element: section("not-found", heading("Not found"), el("p", {}, `No page at ${route.path}.`), nav()) };
  }
}
