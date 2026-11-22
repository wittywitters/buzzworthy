// Hash router. Routes look like "#/play?room=ABCD": the query sits inside the
// hash, so params are always parsed from location.hash, never location.search.

export type RouteName = "home" | "host" | "play" | "edit" | "notFound";

export interface Route {
  name: RouteName;
  /** The path part of the hash, e.g. "/play". */
  path: string;
  params: Record<string, string>;
}

const PATHS: Record<string, RouteName> = {
  "/": "home",
  "/host": "host",
  "/play": "play",
  "/edit": "edit",
};

/** Parse a location hash such as "#/play?room=ABCD" into a route. */
export function parseHash(hash: string): Route {
  let rest = hash.startsWith("#") ? hash.slice(1) : hash;
  if (!rest.startsWith("/")) rest = "/" + rest;

  const q = rest.indexOf("?");
  let path = q === -1 ? rest : rest.slice(0, q);
  const query = q === -1 ? "" : rest.slice(q + 1);

  if (path.length > 1 && path.endsWith("/")) path = path.replace(/\/+$/, "");

  const params: Record<string, string> = {};
  for (const [key, value] of new URLSearchParams(query)) params[key] = value;

  return { name: PATHS[path] ?? "notFound", path, params };
}

/** Build a hash for a path and params, e.g. ("/play", {room: "ABCD"}) -> "#/play?room=ABCD". */
export function buildHash(path: string, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params).toString();
  return "#" + path + (query ? "?" + query : "");
}

/** The route for the current page. */
export function currentRoute(): Route {
  return parseHash(window.location.hash);
}

/**
 * Change route without adding a history entry, so a back swipe can't leave a game.
 * replaceState does not fire hashchange, so listeners are told directly.
 */
export function replaceRoute(path: string, params: Record<string, string> = {}): void {
  history.replaceState(history.state, "", buildHash(path, params));
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/** Call `render` now and on every hash change. Returns a function that stops listening. */
export function startRouter(render: (route: Route) => void): () => void {
  const onChange = () => render(currentRoute());
  window.addEventListener("hashchange", onChange);
  onChange();
  return () => window.removeEventListener("hashchange", onChange);
}
