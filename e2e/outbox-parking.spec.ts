import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * The outbox sends one capture at a time from the oldest. One whose photo the server refuses every time (a 500 from
 * a handler bug) used to hold up every capture queued behind it, for ever. It is parked after a few tries instead,
 * stays whole on the device, and goes through once the server takes it.
 */
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

const serverIdeas = async (page: Page) =>
  (
    (await (await page.request.get("/api/items")).json()) as {
      items: { id: string; note: string; photos: unknown[] }[];
    }
  ).items;

async function capture(page: Page, note: string) {
  await page.getByRole("button", { name: "New idea" }).click();
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await page.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await sheet.getByRole("textbox", { name: "Note" }).fill(note);
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
}

test("a capture whose photo the server keeps refusing doesn't hold up the one after it", async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();

  // The first photo upload seen is the stuck one: every try of it gets a 500.
  let stuck: string | undefined;
  let stuckTries = 0;
  await page.route("**/api/items/*/photos/*", async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    const id = /\/items\/([^/]+)\/photos\//.exec(route.request().url())?.[1];
    stuck ??= id;
    if (id !== stuck) return route.fallback();
    stuckTries += 1;
    await route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "internal", message: "Boom" } }),
    });
  });

  await capture(page, "Stuck capture");
  await expect.poll(() => stuckTries, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  await capture(page, "Capture behind it");

  // The second capture and its photo reach the server while the first is still refused.
  await expect
    .poll(async () => (await serverIdeas(page)).find((i) => i.note === "Capture behind it")?.photos.length ?? 0, {
      timeout: 30_000,
    })
    .toBe(1);
  expect((await serverIdeas(page)).find((i) => i.note === "Stuck capture")?.photos.length).toBe(0);

  // The server takes it again: it arrives too, once, and nothing doubles.
  await page.unroute("**/api/items/*/photos/*");
  await expect
    .poll(async () => (await serverIdeas(page)).find((i) => i.note === "Stuck capture")?.photos.length ?? 0, {
      timeout: 90_000,
    })
    .toBe(1);
  const ideas = await serverIdeas(page);
  expect(ideas).toHaveLength(2);
  expect(ideas.flatMap((i) => i.photos)).toHaveLength(2);
});
