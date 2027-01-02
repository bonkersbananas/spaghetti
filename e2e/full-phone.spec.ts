import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7 on a phone whose storage is full: what it can't keep waits in the page and is sent from there. Without a
 * signal, or when that takes long, the person hears that Spaghetti has to stay open.
 */
// The app is on the phone, as after a first visit: the toast's code too.
test.use({ serviceWorkers: "allow" });
test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
  await page.goto("/ideas");
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
});
test.afterEach(async ({ page, context }) => {
  await context.setOffline(false);
  await clearIdeas(page);
});

/** Nothing more fits, or there is room again. */
const fill = (page: Page, full = true) =>
  page.evaluate((full) => {
    const store = IDBObjectStore.prototype as IDBObjectStore & { room?: IDBObjectStore["put"] };
    store.room ??= store.put;
    store.put = full
      ? () => {
          throw new DOMException("No room", "QuotaExceededError");
        }
      : store.room;
  }, full);
/** How many entries the phone itself holds. */
const onPhone = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open("spaghetti");
        open.onsuccess = () => {
          const all = open.result.transaction("outbox").objectStore("outbox").count();
          all.onsuccess = () => resolve(all.result);
        };
      }),
  );
const photosOfIdeas = async (page: Page) => {
  const answer = await page.request.get("/api/items?stage=idea");
  return ((await answer.json()) as { items: { photos: unknown[] }[] }).items.map((idea) => idea.photos.length);
};
const said = (page: Page) => page.getByText(/^Couldn't keep this on (your phone|this device)$/);

/** Saves an idea with a note and a photo. */
async function capture(page: Page) {
  await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await sheet.getByTestId("photo-input").last().setInputFiles("e2e/fixtures/tugboat.jpg");
  await sheet.getByRole("textbox", { name: "Note" }).fill("A tugboat for the bath, hull in PETG");
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();
  return async () => {
    await sheet.getByRole("button", { name: "Save idea" }).click();
    await expect(sheet).toBeHidden();
  };
}

test("without a signal it is said once, until the idea is sent from the page", async ({ page, context }) => {
  const save = await capture(page);
  await fill(page);
  await context.setOffline(true);
  await save();
  await expect(said(page)).toBeVisible();
  await expect(page.getByText(/^Leave Spaghetti open until it's sent\./)).toBeVisible();
  await expect(page.getByText("A tugboat for the bath, hull in PETG").first()).toBeVisible();
  expect(await onPhone(page)).toBe(0);

  await context.setOffline(false);
  await expect.poll(() => photosOfIdeas(page), { timeout: 20_000 }).toEqual([1]);
  await expect(said(page)).toHaveCount(0);
});

test("once there is room it is on the phone, and is no longer said", async ({ page, context }) => {
  const save = await capture(page);
  await fill(page);
  await context.setOffline(true);
  await save();
  await expect(said(page)).toBeVisible();
  await fill(page, false);
  // Coming back from making room.
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(said(page)).toHaveCount(0);
  expect(await onPhone(page)).toBe(1);
});

test("with a signal nothing is said unless it is still unsent after ten seconds", async ({ page }) => {
  let go: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    go = resolve;
  });
  await page.route("**/api/items", async (route) => {
    if (route.request().method() === "POST") await gate;
    await route.fallback();
  });
  const save = await capture(page);
  await page.clock.install();
  await fill(page);
  await save();
  await page.clock.runFor(9000);
  await expect(said(page)).toHaveCount(0);
  await page.clock.runFor(2000);
  await expect(said(page)).toBeVisible();
  await page.clock.resume();
  go();
  await expect.poll(() => photosOfIdeas(page), { timeout: 20_000 }).toEqual([1]);
  await expect(said(page)).toHaveCount(0);
});

test("a logged attempt waits in the page too, and it is said", async ({ page, context }) => {
  const id = crypto.randomUUID();
  const headers = { Origin: new URL(page.url()).origin };
  await page.request.post("/api/items", { headers, data: { id, title: "Towel hook", stage: "building" } });
  await page.goto(`/builds/${id}`);
  await page
    .getByRole("button", { name: /^(Log an attempt|Log attempt|Log the first attempt)/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await fill(page);
  await context.setOffline(true);
  await sheet.getByRole("button", { name: /^Log attempt/ }).click();
  await expect(said(page)).toBeVisible();

  await context.setOffline(false);
  const attempts = async () => {
    const answer = await page.request.get(`/api/items/${id}`);
    return ((await answer.json()) as { item: { attempts: unknown[] } }).item.attempts.length;
  };
  await expect.poll(attempts, { timeout: 20_000 }).toBe(1);
  await expect(said(page)).toHaveCount(0);
});
