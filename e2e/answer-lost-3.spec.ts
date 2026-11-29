import { expect, type Page, test } from "@playwright/test";
import { loseAnswer } from "./fixtures/answer-lost";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case for the outbox (captures and photos): a send that landed while its answer was
 * lost is sent again by the outbox's retry. Meanwhile the other device may have changed the same thing; the retry
 * must not undo that.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

type ServerItem = { id: string; title: string | null; note: string; stage: string; photos: Array<{ id: string }> };
const ideas = async (page: Page) =>
  ((await (await page.request.get("/api/items?stage=idea,building")).json()) as { items: ServerItem[] }).items;
const itemOf = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: ServerItem }).item;

async function capture(page: Page, note: string, photo?: string) {
  await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet).toBeVisible();
  if (photo) {
    await page.getByTestId("photo-input").setInputFiles(photo);
    await expect(sheet.getByRole("img")).toHaveCount(1);
  }
  await sheet.getByRole("textbox", { name: "Note" }).fill(note);
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
}

test("a capture whose answer was lost doesn't undo what the other device changed before its retry", async ({
  page,
}) => {
  const lost = await loseAnswer(page, "**/api/items", { method: "POST" });
  await capture(page, "Cable clips for the desk");
  await lost.landed();
  const [made] = await ideas(page);
  expect(made).toBeDefined();
  const id = (made as ServerItem).id;
  // The other person names it and starts it as a build, while this phone hears nothing back.
  const theirs = await page.request.patch(`/api/items/${id}`, {
    headers: headers(page),
    data: { title: "Desk clips", stage: "building" },
  });
  expect(theirs.ok()).toBe(true);
  const retried = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().endsWith("/api/items"),
    { timeout: 20_000 },
  );
  await lost.stop();
  await retried;
  await page.waitForTimeout(1500);
  const item = await itemOf(page, id);
  expect(item.title).toBe("Desk clips");
  expect(item.stage).toBe("building");
  expect(item.note).toBe("Cable clips for the desk");
  expect(await ideas(page)).toHaveLength(1);
});

test("a photo whose upload answer was lost isn't brought back by its retry after the other device deleted it", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Photo kept once", note: "" } });
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Photo kept once");
  const lost = await loseAnswer(page, `**/api/items/${id}/photos/*`, { method: "PUT" });
  await page.getByTestId("photo-input").first().setInputFiles("e2e/fixtures/tugboat.jpg");
  await lost.landed();
  const [photo] = (await itemOf(page, id)).photos;
  expect(photo).toBeDefined();
  // The other person deletes it before this phone's retry.
  const deleted = await page.request.delete(`/api/photos/${(photo as { id: string }).id}`, { headers: headers(page) });
  expect(deleted.ok()).toBe(true);
  const retried = page.waitForResponse(
    (response) => response.request().method() === "PUT" && response.url().includes(`/api/items/${id}/photos/`),
    { timeout: 20_000 },
  );
  await lost.stop();
  await retried;
  await page.waitForTimeout(1000);
  expect((await itemOf(page, id)).photos).toHaveLength(0);
});

test("a title typed while a capture's answer was lost reaches the server after the retry", async ({ page }) => {
  const lost = await loseAnswer(page, "**/api/items", { method: "POST" });
  await capture(page, "Spool holder for the shelf");
  await lost.landed();
  const [made] = await ideas(page);
  const id = (made as ServerItem).id;
  // Still waiting in the outbox here: the title goes into it.
  await page.goto(`/ideas/${id}`);
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toBeVisible();
  await title.fill("Shelf spool holder");
  await page.waitForTimeout(1000);
  await lost.stop();
  await expect.poll(async () => (await itemOf(page, id)).title, { timeout: 30_000 }).toBe("Shelf spool holder");
  expect((await itemOf(page, id)).note).toBe("Spool holder for the shelf");
});
