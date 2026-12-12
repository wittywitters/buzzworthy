// One clue as people play it: a host page, and three phones buzzing.
import type { Page } from "@playwright/test";
import { createRoom, expect, join, test } from "./fixtures";

const buzzer = (phone: Page) => phone.locator(".buzzer");
const label = (phone: Page) => phone.locator(".buzzer-label");
const myScore = (phone: Page) => phone.locator(".me-score");
const winner = (host: Page) => host.locator(".winner");
const scores = (host: Page) => host.locator(".score");
const press = (host: Page, name: string) => host.getByRole("button", { name, exact: true }).click();

/** A finger landing on the buzzer and staying there. Unlike tap(), it doesn't wait for anything first. */
const fingerDown = (phone: Page) => buzzer(phone).dispatchEvent("pointerdown", { pointerType: "touch", isPrimary: true });

type Open = (path?: string) => Promise<Page>;

/** A host showing the test clue to Sam, Ana and Bo. */
async function startClue(newPlayer: Open, newPhone: Open) {
  const host = await newPlayer("#/host");
  const link = `#/play?room=${await createRoom(host)}`;
  const [sam, ana, bo] = await Promise.all([newPhone(link), newPhone(link), newPhone(link)]);
  // One at a time, so the seats are in this order.
  for (const [phone, name] of [[sam, "Sam"], [ana, "Ana"], [bo, "Bo"]] as const) {
    await join(phone, name);
    await expect(host.locator(".player-name", { hasText: name })).toBeVisible();
  }
  await press(host, "Play a test clue");
  const phones = [sam, ana, bo];
  for (const phone of phones) await expect(label(phone)).toHaveText("Wait");
  return { host, sam, ana, bo, phones };
}

test("the first buzz wins, the others lock, and scores change", async ({ newPlayer, newPhone }) => {
  const { host, sam, ana, bo, phones } = await startClue(newPlayer, newPhone);
  await expect(scores(host)).toHaveText(["Sam0", "Ana0", "Bo0"]);

  await press(host, "Open buzzers");
  for (const phone of phones) await expect(label(phone)).toHaveText("Buzz!");
  await buzzer(ana).tap();
  await expect(winner(host)).toHaveText("Ana");
  await expect(label(ana)).toHaveText("You're up");
  for (const phone of [sam, bo]) {
    await expect(label(phone)).toHaveText("Locked");
    await buzzer(phone).tap();
  }
  await expect(winner(host)).toHaveText("Ana");

  // Wrong: Ana pays for it and is out, and the other two get a chance.
  await press(host, "Incorrect");
  await expect(scores(host)).toHaveText(["Sam0", "Ana-200", "Bo0"]);
  await expect(myScore(ana)).toHaveText("-200");
  await expect(label(ana)).toHaveText("Locked");
  for (const phone of [sam, bo]) await expect(label(phone)).toHaveText("Buzz!");
  await buzzer(ana).tap();
  await buzzer(bo).tap();
  await expect(winner(host)).toHaveText("Bo");
  await expect(label(bo)).toHaveText("You're up");
  await expect(label(sam)).toHaveText("Locked");

  await press(host, "Correct");
  await expect(scores(host)).toHaveText(["Sam0", "Ana-200", "Bo200"]);
  await expect(myScore(bo)).toHaveText("200");
  await expect(host.getByText("What are bees?")).toBeVisible();

  // Skipping changes nothing, even with someone up.
  await press(host, "Play it again");
  await press(host, "Open buzzers");
  await expect(label(ana)).toHaveText("Buzz!");
  await buzzer(ana).tap();
  await expect(winner(host)).toHaveText("Ana");
  await press(host, "Skip");
  await expect(scores(host)).toHaveText(["Sam0", "Ana-200", "Bo200"]);

  await press(host, "Back to lobby");
  for (const phone of phones) await expect(phone.getByRole("heading", { name: "You're in" })).toBeVisible();
});

test("three phones buzzing at once make one winner", async ({ newPlayer, newPhone }) => {
  const { host, phones } = await startClue(newPlayer, newPhone);
  for (let round = 0; round < 5; round++) {
    await press(host, "Open buzzers");
    for (const phone of phones) await expect(label(phone)).toHaveText("Buzz!");
    await Promise.all(phones.map(fingerDown));
    await expect(winner(host)).toBeVisible();
    const name = await winner(host).innerText();
    for (const [i, phone] of phones.entries()) {
      await expect(label(phone)).toHaveText(["Sam", "Ana", "Bo"][i] === name ? "You're up" : "Locked");
    }
    await press(host, "Skip");
    await press(host, "Play it again");
  }
});

test("buzzing early locks that phone out for half a second", async ({ newPlayer, newPhone }) => {
  const { host, sam, ana } = await startClue(newPlayer, newPhone);
  // Half a second is too short to look for from here, so the page notes each label and when it appeared.
  await ana.evaluate(() => {
    const seen: [string, number][] = [];
    const label = document.querySelector(".buzzer-label")!;
    new MutationObserver(() => {
      if (seen.at(-1)?.[0] !== label.textContent) seen.push([label.textContent, performance.now()]);
    }).observe(label, { childList: true });
    Object.assign(window, { seen });
  });
  const seen = () => ana.evaluate(() => (window as unknown as { seen: [string, number][] }).seen);

  await fingerDown(ana);
  await expect.poll(async () => (await seen()).map(([text]) => text)).toEqual(["Too early", "Wait"]);
  const [early, over] = await seen();
  // A little less than 500 if the first message was slower than the second.
  expect(over![1] - early![1]).toBeGreaterThan(400);
  await expect(label(sam)).toHaveText("Wait");
  await expect(winner(host)).toHaveCount(0);

  await press(host, "Open buzzers");
  await expect(label(ana)).toHaveText("Buzz!");
  await buzzer(ana).tap();
  await expect(winner(host)).toHaveText("Ana");
});

test("the buzzer fills the phone, and a press doesn't wait for the finger to lift", async ({ newPlayer, newPhone }) => {
  const { host, sam } = await startClue(newPlayer, newPhone);
  const { width, height } = (await buzzer(sam).boundingBox())!;
  const screen = sam.viewportSize()!;
  expect((width * height) / (screen.width * screen.height)).toBeGreaterThan(0.8);
  expect(await sam.evaluate(() => [document.documentElement.scrollHeight - innerHeight, document.documentElement.scrollWidth - innerWidth])).toEqual([0, 0]);
  expect(await buzzer(sam).evaluate((node) => [getComputedStyle(node).touchAction, getComputedStyle(node).userSelect])).toEqual(["none", "none"]);

  await press(host, "Open buzzers");
  await expect(label(sam)).toHaveText("Buzz!");
  const touch = await sam.context().newCDPSession(sam);
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: width / 2, y: height / 2 }] });
  await expect(winner(host)).toHaveText("Sam");
  await expect(label(sam)).toHaveText("You're up");
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
});
