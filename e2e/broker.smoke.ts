// Run by `bun run smoke`, against the real public broker. Not part of CI.
import { createRoom, expect, join, test } from "./fixtures";

test("a phone joins a host through the public broker", async ({ newPlayer, newPhone }) => {
  const host = await newPlayer("#/host");
  host.on("websocket", (socket) => {
    const { host: server, pathname } = new URL(socket.url());
    if (pathname.endsWith("/peerjs")) console.log(`Broker: ${server}`);
  });
  const code = await createRoom(host);
  const phone = await newPhone(`#/play?room=${code}`);
  await join(phone, "Smoke");
  await expect(phone.getByRole("heading", { name: "You're in" })).toBeVisible();
  await expect(host.locator(".player-name")).toHaveText(["Smoke"]);
});

test("the public broker says when a room doesn't exist", async ({ newPhone }) => {
  const phone = await newPhone("#/play?room=ZZZZ");
  await join(phone, "Smoke");
  await expect(phone.getByRole("alert")).toHaveText("Room ZZZZ not found. Check the code on the TV.");
});
