import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers.ts";

/**
 * A print's bed card leads with that print's own newest photo (the printer's camera frame, or one a person took), not
 * the build's own first photo (decision 0088); a build whose latest attempt worked leads with that attempt's photo.
 */

test.beforeEach(async ({ page }) => signIn(page));
test.afterEach(async ({ page }) => clearIdeas(page));

const origin = (page: Page) => new URL(page.url()).origin;

async function addPhoto(page: Page, itemId: string, photoId: string, fixture: string, attemptId?: string) {
  const buffer = readFileSync(`e2e/fixtures/${fixture}`);
  const made = await page.request.put(`/api/items/${itemId}/photos/${photoId}`, {
    headers: { Origin: origin(page) },
    multipart: {
      width: "1600",
      height: "1200",
      color: "#6b5a4a",
      position: "0",
      ...(attemptId ? { attemptId } : {}),
      large: { name: "large.jpg", mimeType: "image/jpeg", buffer },
      thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer },
    },
  });
  expect(made.ok()).toBe(true);
}

test("a bed card leads with its print's own frame, not the build's first photo", async ({ page }) => {
  const headers = { Origin: origin(page) };
  const id = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  const ownPhoto = crypto.randomUUID();
  const framePhoto = crypto.randomUUID();
  const title = `Gears ${id.slice(0, 8)}`;
  expect((await page.request.post("/api/items", { headers, data: { id, title, stage: "building" } })).ok()).toBe(true);
  await addPhoto(page, id, ownPhoto, "tugboat.jpg");
  expect(
    (
      await page.request.post(`/api/items/${id}/attempts`, { headers, data: { id: attemptId, printedAt: Date.now() } })
    ).ok(),
  ).toBe(true);
  await addPhoto(page, id, framePhoto, "model-1.jpg", attemptId);

  await page.goto("/builds");
  const card = page.locator("article", { hasText: title }).first();
  await expect(card).toBeVisible();
  await expect(card.locator(`img[src*="${framePhoto}"]`).first()).toBeAttached();
  await expect(card.locator(`img[src*="${ownPhoto}"]`)).toHaveCount(0);
});

test("a build whose attempt worked leads with that attempt's photo", async ({ page }) => {
  const headers = { Origin: origin(page) };
  const id = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  const ownPhoto = crypto.randomUUID();
  const workedPhoto = crypto.randomUUID();
  const title = `Hooks ${id.slice(0, 8)}`;
  expect((await page.request.post("/api/items", { headers, data: { id, title, stage: "building" } })).ok()).toBe(true);
  await addPhoto(page, id, ownPhoto, "tugboat.jpg");
  expect(
    (
      await page.request.post(`/api/items/${id}/attempts`, {
        headers,
        data: { id: attemptId, printedAt: Date.now() - 3_600_000, endedAt: Date.now() - 1_800_000, outcome: "success" },
      })
    ).ok(),
  ).toBe(true);
  await addPhoto(page, id, workedPhoto, "model-1.jpg", attemptId);

  await page.goto("/builds");
  const card = page.getByRole("link", { name: new RegExp(title) }).first();
  await expect(card.locator(`img[src*="${workedPhoto}"]`).first()).toBeAttached();
  await expect(card.locator(`img[src*="${ownPhoto}"]`)).toHaveCount(0);
});

test("a print with no frame of its own shows no other attempt's photo", async ({ page }) => {
  const headers = { Origin: origin(page) };
  const id = crypto.randomUUID();
  const earlier = crypto.randomUUID();
  const printing = crypto.randomUUID();
  const earlierFrame = crypto.randomUUID();
  const title = `Clips ${id.slice(0, 8)}`;
  expect((await page.request.post("/api/items", { headers, data: { id, title, stage: "building" } })).ok()).toBe(true);
  expect(
    (
      await page.request.post(`/api/items/${id}/attempts`, {
        headers,
        data: { id: earlier, printedAt: Date.now() - 7_200_000, endedAt: Date.now() - 3_600_000, outcome: "success" },
      })
    ).ok(),
  ).toBe(true);
  await addPhoto(page, id, earlierFrame, "model-1.jpg", earlier);
  expect(
    (
      await page.request.post(`/api/items/${id}/attempts`, { headers, data: { id: printing, printedAt: Date.now() } })
    ).ok(),
  ).toBe(true);

  await page.goto("/builds");
  const card = page.locator("article", { hasText: title }).first();
  await expect(card).toBeVisible();
  await expect(card.getByText("Printing", { exact: false }).first()).toBeVisible();
  await expect(card.locator(`img[src*="${earlierFrame}"]`)).toHaveCount(0);
});

test("an open build page leads with the frame of the print that starts", async ({ page }) => {
  const headers = { Origin: origin(page) };
  const id = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  const ownPhoto = crypto.randomUUID();
  const framePhoto = crypto.randomUUID();
  const title = `Latch ${id.slice(0, 8)}`;
  expect((await page.request.post("/api/items", { headers, data: { id, title, stage: "building" } })).ok()).toBe(true);
  await addPhoto(page, id, ownPhoto, "tugboat.jpg");
  await page.goto(`/builds/${id}`);
  const carousel = page.getByRole("region", { name: "Photos" });
  await expect(carousel.locator(`img[src*="${ownPhoto}"]`).first()).toBeAttached();

  // Let the change feed start (it loads on idle and its first answer only learns where the feed ends).
  await page.waitForTimeout(2500);
  // The print starts and the printer's camera frame arrives while the page is open: it becomes the large picture.
  expect(
    (
      await page.request.post(`/api/items/${id}/attempts`, { headers, data: { id: attemptId, printedAt: Date.now() } })
    ).ok(),
  ).toBe(true);
  await addPhoto(page, id, framePhoto, "model-1.jpg", attemptId);
  // No reload: the change feed brings it in (a window focus asks at once; the first answer only learns the feed's end,
  // so ask again until the frame is on the page).
  await expect(async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(carousel.locator(`img[src*="${framePhoto}"]`).first()).toBeAttached({ timeout: 1500 });
  }).toPass({ timeout: 30_000 });
  // The strip's picked thumbnail is the one the large picture shows: the print's frame, not the build's first photo.
  const picked = page.locator("[aria-current='true']").filter({ has: page.locator(`img[src*="${framePhoto}"]`) });
  await expect(picked).toHaveCount(1);
});
