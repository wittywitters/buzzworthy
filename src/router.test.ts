import { afterEach, describe, expect, test } from "bun:test";
import { buildHash, currentRoute, parseHash, replaceRoute, startRouter, type Route } from "./router";

describe("parseHash", () => {
  test("empty hash is home", () => {
    expect(parseHash("")).toEqual({ name: "home", path: "/", params: {} });
    expect(parseHash("#")).toEqual({ name: "home", path: "/", params: {} });
    expect(parseHash("#/")).toEqual({ name: "home", path: "/", params: {} });
  });

  test("known routes", () => {
    expect(parseHash("#/host").name).toBe("host");
    expect(parseHash("#/play").name).toBe("play");
    expect(parseHash("#/edit").name).toBe("edit");
  });

  test("params come from inside the hash", () => {
    expect(parseHash("#/play?room=ABCD")).toEqual({ name: "play", path: "/play", params: { room: "ABCD" } });
    expect(parseHash("#/edit?board=a%20b&x=1").params).toEqual({ board: "a b", x: "1" });
  });

  test("tolerates a missing slash and a trailing slash", () => {
    expect(parseHash("#play?room=WXYZ")).toEqual({ name: "play", path: "/play", params: { room: "WXYZ" } });
    expect(parseHash("#/host/").name).toBe("host");
  });

  test("unknown paths are notFound", () => {
    expect(parseHash("#/nope")).toEqual({ name: "notFound", path: "/nope", params: {} });
  });
});

describe("buildHash", () => {
  test("round-trips with parseHash", () => {
    const hash = buildHash("/play", { room: "ABCD" });
    expect(hash).toBe("#/play?room=ABCD");
    expect(parseHash(hash).params.room).toBe("ABCD");
    expect(buildHash("/edit")).toBe("#/edit");
  });
});

describe("router in the page", () => {
  let stop: (() => void) | undefined;
  afterEach(() => {
    stop?.();
    stop = undefined;
    history.replaceState(null, "", "#");
  });

  test("reads location.hash, not location.search", () => {
    history.replaceState(null, "", "/buzzworthy/?room=NOPE#/play?room=ABCD");
    expect(currentRoute()).toEqual({ name: "play", path: "/play", params: { room: "ABCD" } });
  });

  test("renders now and on every route change", () => {
    history.replaceState(null, "", "#/host");
    const seen: Route[] = [];
    stop = startRouter((r) => seen.push(r));
    expect(seen.map((r) => r.name)).toEqual(["host"]);

    replaceRoute("/play", { room: "QRST" });
    expect(window.location.hash).toBe("#/play?room=QRST");
    expect(seen.at(-1)).toEqual({ name: "play", path: "/play", params: { room: "QRST" } });
  });

  test("replaceRoute does not add a history entry", () => {
    const before = history.length;
    replaceRoute("/edit");
    expect(history.length).toBe(before);
  });
});
