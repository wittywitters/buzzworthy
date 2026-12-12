import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { App } from "./app";
import type { Screen } from "./dom";
import { createRoom, type HostRoom } from "./host/room";
import { MemoryNetwork } from "./net/memoryTransport";
import { currentRoute, parseHash } from "./router";
import { createScreen } from "./screens";
import { flush, hushErrors, memoryStore, testApp } from "./testing";

let shown: Screen | null = null;
let restoreErrors: () => void;

/** Show a screen the way main.ts does. */
function show(hash: string, app: App = testApp()): HTMLElement {
  shown?.dispose?.();
  shown = createScreen(parseHash(hash), app);
  document.body.replaceChildren(shown.element);
  return shown.element;
}

const page = () => document.body.textContent ?? "";
const errors = () => [...document.querySelectorAll('[role="alert"]')].map((node) => node.textContent);
const box = () => document.querySelector("input")!;

function press(label: string): void {
  const button = [...document.querySelectorAll("button")].find((node) => (node.getAttribute("aria-label") ?? node.textContent) === label);
  if (!button) throw new Error(`No "${label}" button in: ${page()}`);
  button.click();
}

function type(text: string): void {
  box().value = text;
  box().dispatchEvent(new Event("input", { bubbles: true }));
}

async function submit(text: string): Promise<void> {
  type(text);
  document.querySelector("form")!.requestSubmit();
  await flush();
}

beforeEach(() => {
  restoreErrors = hushErrors();
});
afterEach(() => {
  shown?.dispose?.();
  shown = null;
  location.hash = "";
  restoreErrors();
});

describe("routes", () => {
  test.each([
    ["#/host", "host"],
    ["#/play", "play"],
    ["#/play?room=ABCD", "play"],
    ["#/edit", "edit"],
    ["#/", "home"],
    ["#/missing", "not-found"],
  ])("%s shows the %s screen", (hash, name) => {
    expect(show(hash).dataset.screen).toBe(name);
  });

  test("home links to each screen", () => {
    show("#/");
    const hrefs = [...document.querySelectorAll("a")].map((a) => a.getAttribute("href"));
    expect(hrefs).toEqual(["#/host", "#/play", "#/edit"]);
  });
});

describe("host screen", () => {
  const code = () => document.querySelector(".code")?.textContent ?? "";
  const players = () => [...document.querySelectorAll(".player-name")].map((node) => node.textContent);

  async function host(network = new MemoryNetwork()) {
    show("#/host", testApp(network));
    press("Create room");
    await flush();
    const join = async (name: string) => {
      const phone = await network.open();
      const connection = await phone.connect(`buzzworthy-v1-${code()}`);
      connection.send({ v: 1, type: "hello", playerId: `id of ${name}`, name });
      await flush();
      return connection;
    };
    return { network, join };
  }

  test("shows the code, the address and a QR code", async () => {
    await host();
    expect(code()).toMatch(/^[A-Z]{4}$/);
    expect(page()).toContain("example.com/buzzworthy");
    expect(document.querySelector("img")!.src).toStartWith("data:image/svg+xml,");
    expect(page()).toContain("0 of 12");
  });

  test("lists players, marks the ones who drop, and removes them", async () => {
    const { join } = await host();
    const sam = await join("Sam");
    await join("<b>Ana</b>");
    expect(players()).toEqual(["Sam", "<b>Ana</b>"]);
    expect(page()).toContain("2 of 12");

    sam.close();
    await flush();
    expect(document.querySelector(".player-away")!.textContent).toContain("Sam");
    press("Remove Sam");
    expect(players()).toEqual(["<b>Ana</b>"]);
  });

  test("says when the broker can't be reached, and can try again", async () => {
    const network = new MemoryNetwork();
    network.setBroker(false);
    await host(network);
    expect(errors()).toEqual(["Can't reach the matchmaking server. Check your internet and try again."]);
    network.setBroker(true);
    press("Try again");
    await flush();
    expect(code()).toMatch(/^[A-Z]{4}$/);
  });

  test("leaving the screen ends the room, even one still being made", async () => {
    const { network } = await host();
    expect(network.peers.size).toBe(1);
    show("#/");
    expect(network.peers.size).toBe(0);

    show("#/host", testApp(network));
    press("Create room");
    show("#/");
    await flush();
    expect(network.peers.size).toBe(0);
  });
});

describe("phone screen", () => {
  let network: MemoryNetwork;
  let room: HostRoom;
  beforeEach(async () => {
    network = new MemoryNetwork();
    room = await createRoom({ open: network.open, store: memoryStore(), newCode: () => "ABCD" });
  });

  test("without a room it asks for a code, then goes to that room", async () => {
    show("#/play");
    expect(document.querySelector("label")!.textContent).toBe("Room code");
    await submit(" abcd ");
    expect(currentRoute()).toMatchObject({ name: "play", params: { room: "ABCD" } });
  });

  test("the code box holds 4 letters, and a bad code is explained", async () => {
    show("#/play");
    type("abcde");
    expect(box().value).toBe("abcd");
    for (const bad of ["", "ab", "ab1d", "abco"]) {
      await submit(bad);
      expect(errors()).toEqual([expect.stringContaining("Room codes are 4 letters")]);
      expect(currentRoute().name).toBe("home");
    }
  });

  test("a link with a bad code shows the code box and what was wrong", () => {
    show("#/play?room=AB1");
    expect(box().value).toBe("AB1");
    expect(errors()).toHaveLength(1);
  });

  test("joins by name, and remembers it for next time", async () => {
    const app = testApp(network);
    show("#/play?room=abcd", app);
    expect(page()).toContain("Room ABCD");
    await submit("  Sam ");
    expect(page()).toContain("You're in");
    expect(document.querySelector(".joined-name")!.textContent).toBe("Sam");
    expect(room.players).toMatchObject([{ name: "Sam", seat: 0 }]);

    // As after a reload: same seat, not a second Sam.
    show("#/play?room=ABCD", app);
    expect(box().value).toBe("Sam");
    await submit("Sam");
    expect(room.players).toMatchObject([{ name: "Sam", seat: 0, connected: true }]);
  });

  test("names are 1 to 16 characters", async () => {
    show("#/play?room=ABCD", testApp(network));
    await submit("   ");
    expect(errors()).toEqual(["Type a name, up to 16 characters."]);
    type("x".repeat(20));
    expect(box().value).toBe("x".repeat(16));
    type("🐝".repeat(16));
    expect(box().value).toBe("🐝".repeat(16));
    expect(room.players).toEqual([]);
  });

  test("says when the room isn't there, and offers another code", async () => {
    show("#/play?room=WXYZ", testApp(network));
    await submit("Sam");
    expect(errors()).toEqual(["Room WXYZ not found. Check the code on the TV."]);
    expect(box().value).toBe("Sam");
    press("Use a different code");
    expect(currentRoute()).toMatchObject({ name: "play", params: {} });
  });

  test("a removed player is told, and can join again", async () => {
    show("#/play?room=ABCD", testApp(network));
    await submit("Sam");
    room.kick(room.players[0]!.id);
    await flush();
    expect(errors()).toEqual(["The host removed you from room ABCD. You can join again."]);
    await submit("Sam");
    expect(room.players).toMatchObject([{ name: "Sam" }]);
  });
});
