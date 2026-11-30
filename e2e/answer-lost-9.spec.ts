import { expect, type Page, test } from "@playwright/test";
import { loseAnswer } from "./fixtures/answer-lost";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case for a capture the other phone tidies away (issue 737): the idea's create lands
 * and its answer is lost, and before the outbox tries again the other person moves the idea into a build. The retry
 * is answered with where the idea is now, and the photo queued behind it lands in that build instead of being dropped.
 */
const headers = (page: Page) => ({ Origin: new URL(page.url()).origin });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

type ServerItem = { id: string; note: string; photos: Array<{ id: string }> };
const itemOf = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: ServerItem }).item;

const waiting = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open("spaghetti");
        open.onerror = () => resolve(-1);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("outbox")) return resolve(0);
          const all = db.transaction("outbox").objectStore("outbox").getAll();
          all.onsuccess = () => resolve(all.result.length);
        };
      }),
  );

/** Whether the outbox holds `words` in the capture it still has to send. */
const keeps = (page: Page, words: string) =>
  page.evaluate(
    (text) =>
      new Promise<boolean>((resolve) => {
        const open = indexedDB.open("spaghetti");
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const all = open.result.transaction("outbox").objectStore("outbox").getAll();
          all.onsuccess = () => resolve(JSON.stringify(all.result).includes(text));
        };
      }),
    words,
  );

test("a capture moved into a build while its create's answer was lost brings its photo to the build", async ({
  page,
}) => {
  const buildId = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers: headers(page),
    data: { id: buildId, title: "Towel hook", stage: "building" },
  });
  expect(made.ok()).toBe(true);

  await page.goto("/ideas");
  await expect(page.getByRole("main")).toBeVisible();
  await page.waitForLoadState("networkidle");
  // The create lands, and so does api()'s own resend under the same key; the answers are both lost.
  const lost = await loseAnswer(page, "**/api/items", { method: "POST" });
  await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet).toBeVisible();
  await page.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img")).toHaveCount(1);
  await sheet.getByRole("textbox", { name: "Note" }).fill("Hook with a wider lip");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
  await lost.landed(2);

  const id = (lost.sent[0] as NonNullable<(typeof lost.sent)[0]>).postDataJSON().id as string;
  // The other person tidies it into the towel hook while this phone hears nothing back.
  const moved = await page.request.post(`/api/items/${id}/move`, {
    headers: headers(page),
    data: { targetId: buildId },
  });
  expect(moved.status()).toBe(200);

  await lost.stop();
  await expect.poll(async () => (await itemOf(page, buildId)).photos.length, { timeout: 30_000 }).toBe(1);
  expect((await itemOf(page, buildId)).note).toContain("Hook with a wider lip");
  await expect.poll(() => waiting(page), { timeout: 10_000 }).toBe(0);
});

test("a title typed on the capture while its answer was lost goes to the build's note once the idea was moved", async ({
  page,
}) => {
  const buildId = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id: buildId, title: "Towel hook", stage: "building" },
  });
  await page.goto("/ideas");
  await expect(page.getByRole("main")).toBeVisible();
  await page.waitForLoadState("networkidle");
  const lost = await loseAnswer(page, "**/api/items", { method: "POST" });
  await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("textbox", { name: "Note" }).fill("Hook with a wider lip");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
  await lost.landed(2);
  const id = (lost.sent[0] as NonNullable<(typeof lost.sent)[0]>).postDataJSON().id as string;

  // Still waiting in the outbox here: the title goes into it, not to the server.
  await page.goto(`/ideas/${id}`);
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toBeVisible();
  await title.fill("Wide lip hook");
  await expect.poll(() => keeps(page, "Wide lip hook"), { timeout: 10_000 }).toBe(true);
  const moved = await page.request.post(`/api/items/${id}/move`, {
    headers: headers(page),
    data: { targetId: buildId },
  });
  expect(moved.status()).toBe(200);
  await lost.stop();

  await expect.poll(async () => (await itemOf(page, buildId)).note, { timeout: 30_000 }).toContain("Wide lip hook");
  expect((await itemOf(page, buildId)).note).toContain("Hook with a wider lip");
  await expect.poll(() => waiting(page), { timeout: 10_000 }).toBe(0);
});

test("the words typed on the capture are added to the build's note once, also when the answer to adding them is lost", async ({
  page,
}) => {
  const buildId = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id: buildId, title: "Towel hook", stage: "building" },
  });
  await page.goto("/ideas");
  await expect(page.getByRole("main")).toBeVisible();
  await page.waitForLoadState("networkidle");
  const lost = await loseAnswer(page, "**/api/items", { method: "POST" });
  await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("textbox", { name: "Note" }).fill("Hook with a wider lip");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
  await lost.landed(2);
  const id = (lost.sent[0] as NonNullable<(typeof lost.sent)[0]>).postDataJSON().id as string;

  // Still waiting in the outbox here: the title goes into it, not to the server.
  await page.goto(`/ideas/${id}`);
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toBeVisible();
  await title.fill("Wide lip hook");
  await expect.poll(() => keeps(page, "Wide lip hook"), { timeout: 10_000 }).toBe(true);
  const moved = await page.request.post(`/api/items/${id}/move`, {
    headers: headers(page),
    data: { targetId: buildId },
  });
  expect(moved.status()).toBe(200);
  const addLost = await loseAnswer(page, `**/api/items/${id}/moved-words`, { method: "POST" });
  await lost.stop();
  await addLost.landed(2);
  await addLost.stop();

  await expect.poll(async () => (await itemOf(page, buildId)).note, { timeout: 30_000 }).toContain("Wide lip hook");
  expect((await itemOf(page, buildId)).note).toContain("Hook with a wider lip");
  // The outbox tries the create again after its backoff (2 s, then 4 s).
  await page.waitForTimeout(7000);
  expect(((await itemOf(page, buildId)).note.match(/Wide lip hook/g) ?? []).length).toBe(1);
  await expect.poll(() => waiting(page), { timeout: 10_000 }).toBe(0);
});
