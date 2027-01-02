import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7 on a phone whose storage is full: a capture that can't be kept on it goes straight to the server, and
 * without a signal for that it stays in the sheet, which says why.
 */
test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
  await page.goto("/ideas");
});
test.afterEach(async ({ page, context }) => {
  await context.setOffline(false);
  await clearIdeas(page);
});

/** Nothing more fits: every write is rolled back, as the browser does on a full phone. */
const fill = (page: Page) =>
  page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      this.transaction.abort();
      return request;
    };
  });
/** How many captures the phone itself holds. */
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
const ideas = async (page: Page) =>
  ((await (await page.request.get("/api/items?stage=idea")).json()) as { items: { note: string; photos: unknown[] }[] })
    .items;

/** The sheet with a note and a photo in it. */
async function capture(page: Page) {
  await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await sheet.getByTestId("photo-input").last().setInputFiles("e2e/fixtures/tugboat.jpg");
  await sheet.getByRole("textbox", { name: "Note" }).fill("A tugboat for the bath, hull in PETG");
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();
  return sheet;
}

test("without a signal the capture stays in the sheet, which says why, and is saved once there is one", async ({
  page,
  context,
}) => {
  const sheet = await capture(page);
  await fill(page);
  await context.setOffline(true);
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet.getByText(/is full, so this isn't saved yet/)).toBeVisible();
  await expect(sheet.getByRole("textbox", { name: "Note" })).toHaveValue("A tugboat for the bath, hull in PETG");
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await expect(page.getByText("Saved to Ideas")).toHaveCount(0);

  await context.setOffline(false);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
  await page.waitForTimeout(3000);
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
  await expect
    .poll(async () => (await ideas(page)).map((idea) => idea.photos.length), { timeout: 20_000 })
    .toEqual([1]);
  expect((await ideas(page))[0]?.note).toBe("A tugboat for the bath, hull in PETG");
});

test("with a signal it goes straight to the server", async ({ page }) => {
  const sheet = await capture(page);
  await fill(page);
  let go: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    go = resolve;
  });
  await page.route("**/api/items", async (route) => {
    await gate;
    await route.fallback();
  });
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
  expect(await onPhone(page)).toBe(0);
  go();
  await expect
    .poll(async () => (await ideas(page)).map((idea) => idea.photos.length), { timeout: 20_000 })
    .toEqual([1]);
  await expect(sheet).toBeHidden();
});
