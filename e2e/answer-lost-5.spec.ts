import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case, part five: an outbox photo across an Undo and a refusal of its key, and a field
 * typed back to its old words while the server's copy of the words that landed arrives.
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

async function idea(page: Page, title: string) {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title, note: "" } });
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(title);
  return id;
}
const photosOf = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/items/${id}`)).json()) as { item?: { photos: unknown[] } }).item?.photos ?? [];

test("a photo whose upload the server refused because its idea was deleted is sent again after Undo", async ({
  page,
}) => {
  const id = await idea(page, "Undo keeps the photo");
  // The upload waits until the delete has reached the server, which answers it "not found" (kept under its key).
  let go: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    go = resolve;
  });
  let held = 0;
  let answered = 0;
  await page.route(`**/api/items/${id}/photos/*`, async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    held += 1;
    if (held === 1) await gate;
    const response = await route.fetch();
    answered += 1;
    await route.fulfill({ response });
  });
  await page.getByTestId("photo-input").first().setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect.poll(() => held).toBe(1);
  await page.getByRole("button", { name: "Delete idea" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(async () => (await page.request.get(`/api/items/${id}`)).status()).toBe(404);
  go();
  await expect.poll(() => answered).toBe(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await page.request.get(`/api/items/${id}`)).status()).toBe(200);
  // Brought back, it is a new upload: not the stored "not found" again.
  await expect.poll(async () => (await photosOf(page, id)).length, { timeout: 20_000 }).toBe(1);
});

test("a photo removed while its upload is answered as a reused key is deleted on the server too", async ({ page }) => {
  const id = await idea(page, "Removed meanwhile");
  // The upload lands; its answer waits until the photo has been removed here, and then comes as a key refusal.
  let go: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    go = resolve;
  });
  let landed = 0;
  await page.route(`**/api/items/${id}/photos/*`, async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await route.fetch();
    landed += 1;
    await gate;
    await route.fulfill({
      status: 422,
      json: { error: { code: "key_reused", message: "That Idempotency-Key was used for another request." } },
    });
  });
  await page.getByTestId("photo-input").first().setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect.poll(() => landed).toBe(1);
  expect(await photosOf(page, id)).toHaveLength(1);
  await page.getByRole("button", { name: /^Photo 1/ }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove photo" }).click();
  go();
  await expect.poll(async () => (await photosOf(page, id)).length, { timeout: 15_000 }).toBe(0);
});
