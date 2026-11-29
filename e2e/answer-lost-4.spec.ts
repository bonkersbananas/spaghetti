import { expect, type Page, test } from "@playwright/test";
import { holdAnswer, loseAnswer } from "./fixtures/answer-lost";
import { signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case, part four: an idempotency key belongs to one action. Its own resend (a kept
 * tick sent after a reload) is answered from memory, and that old answer must not be shown over the other person's
 * newer change; a new action of the person's, even the same as one that lost its answers, is done again.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });
const tag = () => Math.random().toString(36).slice(2, 7);

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

async function thing(page: Page) {
  const name = `Tick ${tag()}`;
  const id = crypto.randomUUID();
  const made = await page.request.post("/api/shopping-items", { headers: headers(page), data: { id, name } });
  expect(made.ok()).toBe(true);
  return { id, name };
}
const boughtOnServer = async (page: Page, id: string) =>
  (
    (await (await page.request.get("/api/shopping-items")).json()) as {
      shoppingItems: Array<{ id: string; boughtAt: number | null }>;
    }
  ).shoppingItems.find((item) => item.id === id)?.boughtAt !== null;
const theirTick = (page: Page, id: string, bought: boolean) =>
  page.request.patch(`/api/shopping-items/${id}`, { headers: headers(page), data: { bought } });

test("a tick whose page closed before its answer, sent again on the next visit, shows the other person's newer change", async ({
  page,
}) => {
  const { id, name } = await thing(page);
  await page.goto("/shopping");
  const box = page.getByRole("checkbox", { name: `Bought: ${name}` });
  const held = await holdAnswer(page, `**/api/shopping-items/${id}`, { method: "PATCH" });
  await box.click();
  await held.landed;
  // The page goes before the answer: the tick is kept on the device.
  await page.goto("about:blank");
  await held.lose();
  // The other person puts it back on the list afterwards.
  expect((await theirTick(page, id, false)).ok()).toBe(true);
  const replayed = page.waitForResponse(
    (response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/shopping-items/${id}`),
  );
  await page.goto("/shopping");
  await replayed;
  await page.waitForTimeout(1500);
  expect(await boughtOnServer(page, id)).toBe(false);
  // The screen agrees with the server, not with the first answer.
  await expect(page.getByRole("checkbox", { name: `Bought: ${name}` })).not.toBeChecked();
});

test("a tick whose answers were all lost, ticked again after the other person unticked it, is done again", async ({
  page,
}) => {
  const { id, name } = await thing(page);
  await page.goto("/shopping");
  const box = page.getByRole("checkbox", { name: `Bought: ${name}` });
  const lost = await loseAnswer(page, `**/api/shopping-items/${id}`, { method: "PATCH" });
  await box.click();
  await expect(page.getByText("Couldn't save that")).toBeVisible();
  expect(await boughtOnServer(page, id)).toBe(true);
  await lost.stop();
  expect((await theirTick(page, id, false)).ok()).toBe(true);
  // The connection is back (the probe), and the screen shows it on the list: the person ticks it, now.
  await page
    .waitForResponse((response) => response.url().endsWith("/api/health") && response.ok(), { timeout: 12_000 })
    .catch(() => undefined);
  await expect(box).not.toBeChecked();
  await box.click();
  await expect.poll(() => boughtOnServer(page, id)).toBe(true);
});
