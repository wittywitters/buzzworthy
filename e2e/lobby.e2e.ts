// The lobby as people use it: a host page, and phones joining it.
import type { Locator, Page } from "@playwright/test";
import { create as createQr } from "qrcode";
import { ROOM_CODE_LETTERS } from "../src/net/roomCode";
import { createRoom, expect, join, test } from "./fixtures";

const players = (host: Page) => host.locator(".player-name");
const savedRoom = (host: Page) => host.evaluate(() => JSON.parse(localStorage.getItem("buzzworthy:room") ?? "null") as unknown);

/** Whether the picture on screen is the QR code for `text`: every square is compared. */
async function showsQrFor(picture: Locator, text: string): Promise<boolean> {
  const { modules } = createQr(text);
  const margin = 4;
  const png = (await picture.screenshot()).toString("base64");
  const dark = await picture.page().evaluate(
    async ({ png, size, margin }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = new OffscreenCanvas(image.width, image.height).getContext("2d")!;
      canvas.drawImage(image, 0, 0);
      const square = image.width / (size + 2 * margin);
      const at = (i: number) => Math.floor((i + margin + 0.5) * square);
      return Array.from({ length: size * size }, (_, i) => canvas.getImageData(at(i % size), at(Math.floor(i / size)), 1, 1).data[0]! < 128);
    },
    { png, size: modules.size, margin },
  );
  return dark.every((isDark, i) => isDark === Boolean(modules.data[i]));
}

test("three phones join one host", async ({ newPlayer, newPhone, baseURL }) => {
  const host = await newPlayer("#/host");
  const code = await createRoom(host);
  expect(await savedRoom(host)).toEqual({ code, token: expect.stringMatching(/^[0-9a-f]{32}$/) });

  const link = `${baseURL}#/play?room=${code}`;
  const qr = host.getByRole("img", { name: `QR code for joining room ${code}` });
  await expect.poll(() => showsQrFor(qr, link)).toBe(true);
  expect(await showsQrFor(qr, `${baseURL}#/play?room=AAAA`)).toBe(false);
  await expect(host.getByText(new URL(baseURL!).host + "/buzzworthy")).toBeVisible();
  await expect(host.getByText("0 of 12")).toBeVisible();

  // Two scan the code. The third types it.
  const [sam, ana, sam2] = await Promise.all([newPhone(link), newPhone(link), newPhone("#/play")]);
  await join(sam, "Sam");
  await expect(players(host)).toHaveText(["Sam"]);
  await join(ana, "Ana 🐝");
  await expect(players(host)).toHaveText(["Sam", "Ana 🐝"]);
  await sam2.getByLabel("Room code").fill(code.toLowerCase());
  await sam2.getByRole("button", { name: "Next" }).tap();
  await join(sam2, "Sam");

  await expect(players(host)).toHaveText(["Sam", "Ana 🐝", "Sam 2"]);
  await expect(host.getByText("3 of 12")).toBeVisible();
  for (const [phone, name] of [[sam, "Sam"], [ana, "Ana 🐝"], [sam2, "Sam 2"]] as const) {
    await expect(phone.getByRole("heading", { name: "You're in" })).toBeVisible();
    await expect(phone.locator(".joined-name")).toHaveText(name);
  }
});

test("the host removes a player, who can join again", async ({ newPlayer, newPhone }) => {
  const host = await newPlayer("#/host");
  const code = await createRoom(host);
  const [sam, ana] = await Promise.all([newPhone(`#/play?room=${code}`), newPhone(`#/play?room=${code}`)]);
  await join(sam, "Sam");
  await expect(players(host)).toHaveText(["Sam"]);
  await join(ana, "Ana");
  await expect(players(host)).toHaveText(["Sam", "Ana"]);

  await host.getByRole("button", { name: "Remove Sam" }).click();
  await expect(players(host)).toHaveText(["Ana"]);
  await expect(sam.getByRole("alert")).toHaveText(`The host removed you from room ${code}. You can join again.`);
  await expect(ana.getByRole("heading", { name: "You're in" })).toBeVisible();

  await join(sam, "Samantha");
  await expect(players(host)).toHaveText(["Samantha", "Ana"]);
});

test("a new room whose code is taken gets another one", async ({ newPlayer }) => {
  const [first, second] = await Promise.all([newPlayer("#/host"), newPlayer("#/host")]);
  const code = await createRoom(first);
  // Codes are drawn a byte at a time, so these four bytes make the second host draw the same one.
  await second.evaluate(
    (bytes) => {
      const real = crypto.getRandomValues.bind(crypto);
      crypto.getRandomValues = <T extends ArrayBufferView | null>(array: T): T => {
        const next = array instanceof Uint8Array && array.length === 1 ? bytes.shift() : undefined;
        if (next === undefined) return real(array as never);
        (array as unknown as Uint8Array)[0] = next;
        return array;
      };
    },
    [...code].map((letter) => ROOM_CODE_LETTERS.indexOf(letter)),
  );
  const asked: (string | null)[] = [];
  second.on("websocket", (socket) => asked.push(new URL(socket.url()).searchParams.get("id")));

  const other = await createRoom(second);
  expect(other).not.toBe(code);
  expect(asked).toEqual([`buzzworthy-v1-${code}`, `buzzworthy-v1-${other}`]);
  expect(await savedRoom(second)).toMatchObject({ code: other });
});

test.describe("when joining fails", () => {
  test("no such room", async ({ newPhone }) => {
    const phone = await newPhone("#/play?room=ZZZZ");
    await join(phone, "Sam");
    await expect(phone.getByRole("alert")).toHaveText("Room ZZZZ not found. Check the code on the TV.");
    await phone.getByRole("button", { name: "Use a different code" }).tap();
    await expect(phone.getByLabel("Room code")).toBeVisible();
  });

  test("the broker doesn't answer for 10 seconds", async ({ newPlayer, newPhone }) => {
    const text = "Can't reach the matchmaking server. Check your internet and try again.";
    const [host, phone] = await Promise.all([newPlayer("#/host"), newPhone("#/play?room=ABCD")]);
    for (const page of [host, phone]) {
      // Connects, then says nothing.
      await page.routeWebSocket(/\/peerjs\?/, () => {});
      await page.clock.install();
    }
    await host.getByRole("button", { name: "Create room" }).click();
    await join(phone, "Sam");
    for (const [page, waiting] of [[host, "Creating your room…"], [phone, "Joining…"]] as const) {
      await page.clock.fastForward(8_000);
      await expect(page.getByText(waiting)).toBeVisible();
      await page.clock.fastForward(2_000);
      await expect(page.getByRole("alert")).toHaveText(text);
    }
  });

  test("the host can't be reached for 12 seconds", async ({ newPlayer, newPhone }) => {
    const host = await newPlayer("#/host");
    const code = await createRoom(host);
    const phone = await newPhone(`#/play?room=${code}`);
    // The host's answer never gets through, as when a network blocks the two from talking.
    let blocked = 0;
    await phone.routeWebSocket(/\/peerjs\?/, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (/"type":"(ANSWER|CANDIDATE)"/.test(String(message))) blocked++;
        else socket.send(message);
      });
    });
    await phone.clock.install();
    await join(phone, "Sam");
    await expect.poll(() => blocked).toBeGreaterThan(0);
    await phone.clock.fastForward(8_000);
    await expect(phone.getByText("Joining…")).toBeVisible();
    await phone.clock.fastForward(4_000);
    await expect(phone.getByRole("alert")).toHaveText("Couldn't reach the host. Try again. If it still doesn't work, switch your phone between Wi-Fi and mobile data.");
    await expect(host.getByText("0 of 12")).toBeVisible();
  });
});
