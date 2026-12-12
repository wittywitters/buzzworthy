import "./style.css";
import type { App } from "./app";
import type { Screen } from "./dom";
import { openPeerTransport } from "./net/peerTransport";
import { startRouter } from "./router";
import { createScreen } from "./screens";
import { store } from "./storage";

const root = document.getElementById("app");
if (!root) throw new Error("#app is missing");

const app: App = {
  open: openPeerTransport,
  store,
  siteUrl: new URL(import.meta.env.BASE_URL, location.origin).href,
};

let screen: Screen | null = null;
startRouter((route) => {
  screen?.dispose?.();
  screen = createScreen(route, app);
  root.replaceChildren(screen.element);
});
