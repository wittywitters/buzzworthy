import { describe, expect, test } from "bun:test";
import { parseHash } from "./router";
import { renderScreen } from "./screens";

describe("placeholder screens", () => {
  test.each([
    ["#/host", "host"],
    ["#/play", "play"],
    ["#/edit", "edit"],
    ["#/", "home"],
    ["#/missing", "not-found"],
  ])("%s shows the %s screen", (hash, name) => {
    const node = renderScreen(parseHash(hash));
    expect(node.dataset.screen).toBe(name);
  });

  test("play shows the room from the hash, uppercased", () => {
    const node = renderScreen(parseHash("#/play?room=abcd"));
    expect(node.textContent).toContain("Room ABCD");
  });

  test("home links to each screen", () => {
    document.body.replaceChildren(renderScreen(parseHash("#/")));
    const hrefs = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["#/host", "#/play", "#/edit"]);
  });
});
