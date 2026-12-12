import { expect, test } from "bun:test";
import { joinUrl, shortAddress } from "./joinLink";
import { parseHash } from "./router";

const site = "https://wittywitters.github.io/buzzworthy/";

test("the join link opens the phone screen with the room filled in", () => {
  const url = joinUrl(site, "ABCD");
  expect(url).toBe("https://wittywitters.github.io/buzzworthy/#/play?room=ABCD");
  expect(parseHash(new URL(url).hash)).toMatchObject({ name: "play", params: { room: "ABCD" } });
});

test("the short address is what someone would type", () => {
  expect(shortAddress(site)).toBe("wittywitters.github.io/buzzworthy");
  expect(shortAddress("http://192.168.1.5:5173/buzzworthy/")).toBe("192.168.1.5:5173/buzzworthy");
});
