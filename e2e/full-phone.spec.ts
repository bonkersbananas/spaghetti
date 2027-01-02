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
function rollBack() {
  const put = IDBObjectStore.prototype.put;
  IDBObjectStore.prototype.put = function (...args) {
    const request = put.apply(this, args);
    this.transaction.abort();
    return request;
  };
}
const fill = (page: Page) => page.evaluate(rollBack);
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

async function build(page: Page, attempts: object[] = [], title = "Towel hook") {
  const id = crypto.randomUUID();
  const headers = { Origin: new URL(page.url()).origin };
  await page.request.post("/api/items", { headers, data: { id, title, stage: "building" } });
  for (const data of attempts) await page.request.post(`/api/items/${id}/attempts`, { headers, data });
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(title);
  return id;
}

test("a photo for a build stays in the sheet, still for that build", async ({ page, context }) => {
  const id = await build(page);
  await page.keyboard.press("c");
  await page.getByRole("radio", { name: "This build" }).click();
  const sheet = page.getByRole("dialog", { name: "Add to Towel hook" });
  await sheet.getByTestId("photo-input").last().setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await fill(page);
  await context.setOffline(true);
  await sheet.getByRole("button", { name: "Add to build" }).click();
  await expect(sheet.getByText(/is full, so this isn't saved yet/)).toBeVisible();
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();

  await context.setOffline(false);
  await page.waitForTimeout(3000);
  await sheet.getByRole("button", { name: "Add to build" }).click();
  await expect(sheet).toBeHidden();
  const photos = async () =>
    ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: { photos: unknown[] } }).item.photos.length;
  await expect.poll(photos, { timeout: 20_000 }).toBe(1);
});

test("a passing error with a signal says nothing: the capture goes with the next try", async ({ page }) => {
  const sheet = await capture(page);
  await fill(page);
  let tries = 0;
  await page.route("**/api/items", (route) =>
    route.request().method() === "POST" && ++tries === 1 ? route.fulfill({ status: 500, json: {} }) : route.fallback(),
  );
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect
    .poll(async () => (await ideas(page)).map((idea) => idea.photos.length), { timeout: 20_000 })
    .toEqual([1]);
  await expect(sheet).toBeHidden();
  expect(tries).toBe(2);
});

test("only the photos that aren't on the server come back, for the same build from another page", async ({ page }) => {
  const id = await build(page);
  await page.keyboard.press("c");
  await page.getByRole("radio", { name: "This build" }).click();
  const sheet = page.getByRole("dialog", { name: "Add to Towel hook" });
  await sheet.getByTestId("photo-input").last().setInputFiles(["e2e/fixtures/tugboat.jpg", "e2e/fixtures/tugboat.jpg"]);
  await expect(sheet.getByRole("img", { name: "Photo 2" })).toBeVisible();
  await fill(page);
  const seen = new Set<string>();
  await page.route(`**/api/items/${id}/photos/*`, (route) => {
    seen.add(route.request().url());
    return [...seen].indexOf(route.request().url()) === 0 ? route.fallback() : route.fulfill({ status: 500, json: {} });
  });
  await sheet.getByRole("button", { name: "Add to build" }).click();
  await expect(sheet).toBeHidden();
  await page.getByRole("link", { name: "Ideas", exact: true }).click();
  await expect(sheet.getByText(/is full, so this isn't saved yet/)).toBeVisible({ timeout: 40_000 });
  await expect(sheet.getByRole("img", { name: /^Photo \d/ })).toHaveCount(1);

  // Put away, the warning goes with it.
  await sheet
    .getByRole("button", { name: /remove/i })
    .first()
    .click();
  await expect(page.getByText(/is full, so this isn't saved yet/)).toHaveCount(0);
});

test("a print finished without a signal stays in the sheet with its answer", async ({ page, context }) => {
  await build(page, [{ id: crypto.randomUUID(), outcome: null, printedAt: Date.now() }]);
  await page.keyboard.press("c");
  await page.getByRole("radio", { name: "This print" }).click();
  const sheet = page.getByRole("dialog", { name: "Add to the print" });
  await sheet.getByRole("textbox", { name: "Note" }).fill("Clean first layer");
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await fill(page);
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await sheet.getByRole("button", { name: "Finish print" }).click();
  await expect(sheet.getByText(/is full, so this isn't saved yet/)).toBeVisible();
  await expect(sheet.getByRole("textbox", { name: "Note" })).toHaveValue("Clean first layer");
  await expect(sheet.getByRole("radio", { name: "Worked" })).toBeChecked();
});

test("a capture for one of two prints comes back for that print, and the next one starts on New idea", async ({
  page,
  context,
}) => {
  const printing = () => ({ id: crypto.randomUUID(), outcome: null, printedAt: Date.now() });
  await build(page, [printing()], "Older hook");
  await build(page, [printing()], "Newer hook");
  await page.goto("/ideas");
  await page.keyboard.press("c");
  await page.getByRole("radio", { name: "This print" }).click();
  const sheet = page.getByRole("dialog", { name: "Add to the print" });
  await expect(sheet.getByText("Newer hook, attempt 1, is printing.")).toBeVisible();
  await sheet.getByRole("group", { name: "Which print" }).getByRole("button", { name: "Older hook" }).click();
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("textbox", { name: "Note" }).fill("Clean first layer");
  await fill(page);
  await context.setOffline(true);
  await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(false);
  await sheet.getByRole("button", { name: "Finish print" }).click();
  await expect(sheet.getByText(/is full, so this isn't saved yet/)).toBeVisible();
  await expect(sheet.getByText("Older hook, attempt 1, is printing.")).toBeVisible();
  await expect(sheet.getByRole("radio", { name: "Worked" })).toBeChecked();

  // Saved as an idea instead, its answer still picked.
  await context.setOffline(false);
  await page.waitForTimeout(3000);
  await page.getByRole("radio", { name: "New idea" }).click();
  const idea = page.getByRole("dialog", { name: "New idea" });
  await idea.getByRole("button", { name: "Save idea" }).click();
  await expect(idea).toBeHidden();
  await expect.poll(async () => (await ideas(page)).length, { timeout: 20_000 }).toBe(1);
  await page.keyboard.press("c");
  await expect(idea).toBeVisible();
  await expect(page.getByText(/is full, so this isn't saved yet/)).toHaveCount(0);
});

test("an idea that got there stays, and its missing photo comes back for it", async ({ page }) => {
  const sheet = await capture(page);
  await fill(page);
  await page.route("**/api/items/*/photos/*", (route) => route.fulfill({ status: 500, json: {} }));
  await sheet.getByRole("button", { name: "Save idea" }).click();
  const back = page.getByRole("dialog", { name: "Add to A tugboat for the bath, hull in PETG" });
  await expect(back.getByText(/is full, so this isn't saved yet/)).toBeVisible({ timeout: 40_000 });
  await expect(back.getByRole("textbox", { name: "Note" })).toHaveValue("");
  await page.unroute("**/api/items/*/photos/*");
  await back.getByRole("button", { name: "Add to idea" }).click();
  await expect(back).toBeHidden();
  await expect
    .poll(async () => (await ideas(page)).map((idea) => idea.photos.length), { timeout: 20_000 })
    .toEqual([1]);
});

test("phones: Snap this print goes before a capture that came back", { tag: "@phone" }, async ({
  page,
  context,
  isMobile,
}) => {
  test.skip(!isMobile, "The camera is the phone's.");
  await build(page, [{ id: crypto.randomUUID(), outcome: null, printedAt: Date.now() }], "On the bed");
  await build(page);
  await page.getByRole("button", { name: "New idea" }).click();
  await page.getByRole("radio", { name: "This build" }).click();
  const sheet = page.getByRole("dialog", { name: "Add to Towel hook" });
  await sheet.getByTestId("photo-input").last().setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img", { name: "Photo 1" })).toBeVisible();
  await fill(page);
  await context.setOffline(true);
  await sheet.getByRole("button", { name: "Add to build" }).click();
  await expect(sheet.getByText(/is full, so this isn't saved yet/)).toBeVisible();
  await context.setOffline(false);
  await page.waitForTimeout(3000);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await page.getByRole("link", { name: "Journal", exact: true }).click();
  const card = page.locator("article").filter({ hasText: "On the bed" });
  await card.getByTestId("snap-camera-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(page.getByRole("dialog", { name: "Add to the print" })).toContainText("On the bed, attempt 1");
});

test("something shared into the app is in the sheet when it can't be kept", async ({ page }) => {
  await page.addInitScript(`(${rollBack})()`);
  await page.route("**/api/items", (route) =>
    route.request().method() === "POST" ? route.abort("connectionreset") : route.fallback(),
  );
  await page.goto("/share?title=Cable%20chain&text=For%20the%20desk");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet.getByText(/is full, so this isn't saved yet/)).toBeVisible({ timeout: 25_000 });
  await expect(sheet.getByRole("textbox", { name: "Note" })).toHaveValue(/Cable chain[\s\S]*For the desk/);
  await expect(page.getByRole("dialog", { name: "Into the pot" })).toBeHidden();
});
