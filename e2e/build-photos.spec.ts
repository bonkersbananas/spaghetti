import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers";

// The top of a build shows every photo it has, its own and its attempts' (a print's photo from the printer
// included): adding one never hides another.

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test.afterEach(async ({ page }) => {
  const { items } = await (await page.request.get("/api/items?stage=idea,building,done,shelved")).json();
  for (const item of items) {
    await page.request.delete(`/api/items/${item.id}`, { headers: { Origin: new URL(page.url()).origin } });
  }
});

async function putPhoto(page: Page, itemId: string, attemptId?: string) {
  const buffer = readFileSync("e2e/fixtures/tugboat.jpg");
  const photoId = crypto.randomUUID();
  const response = await page.request.put(`/api/items/${itemId}/photos/${photoId}`, {
    headers: { Origin: new URL(page.url()).origin },
    multipart: {
      width: "1200",
      height: "900",
      color: "#6b5a4a",
      ...(attemptId ? { attemptId } : {}),
      large: { name: "large.jpg", mimeType: "image/jpeg", buffer },
      thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer },
    },
  });
  expect(response.ok()).toBe(true);
  return photoId;
}

test("a photo added at the top of a build leaves its attempts' photos in the strip", { tag: "@phone" }, async ({
  page,
}) => {
  const headers = { Origin: new URL(page.url()).origin };
  const itemId = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id: itemId, title: "Tomato mascot", stage: "building" } });
  const attemptId = crypto.randomUUID();
  const made = await page.request.post(`/api/items/${itemId}/attempts`, {
    headers,
    data: { id: attemptId, outcome: "success", printedAt: Date.now() - 3_600_000 },
  });
  expect(made.ok()).toBe(true);
  await putPhoto(page, itemId, attemptId);

  await page.goto(`/builds/${itemId}`);
  const strip = page.getByRole("list", { name: "Attempts' photos" });
  await expect(strip.getByRole("button", { name: /attempt 1/ })).toBeVisible();

  // Someone adds their own photo to the build: the attempt's stays in the strip, after theirs.
  await putPhoto(page, itemId);
  await page.reload();
  await expect(page.getByRole("list", { name: "Photo order" }).getByRole("button")).toHaveCount(1);
  await expect(strip.getByRole("button", { name: /attempt 1/ })).toBeVisible();
});

test("a long strip still shows its add tiles without scrolling", { tag: "@phone" }, async ({ page }) => {
  const headers = { Origin: new URL(page.url()).origin };
  const itemId = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id: itemId, title: "Tomato mascot", stage: "building" } });
  const attemptId = crypto.randomUUID();
  await page.request.post(`/api/items/${itemId}/attempts`, {
    headers,
    data: { id: attemptId, outcome: "success", printedAt: Date.now() - 3_600_000 },
  });
  for (let i = 0; i < 6; i++) await putPhoto(page, itemId);
  for (let i = 0; i < 4; i++) await putPhoto(page, itemId, attemptId);

  await page.goto(`/builds/${itemId}`);
  await expect(page.getByRole("list", { name: "Photo order" }).getByRole("button")).toHaveCount(6);
  await expect(page.getByRole("button", { name: "Add photos" })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Photo 6" })).not.toBeInViewport();
});

test("a strip with more to the right fades there, never over the photo showing, and one that fits doesn't", {
  tag: "@phone",
}, async ({ page }) => {
  const itemId = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: new URL(page.url()).origin },
    data: { id: itemId, title: "Tomato mascot", stage: "building" },
  });
  await putPhoto(page, itemId);
  await page.goto(`/builds/${itemId}`);
  const photos = page.getByRole("list", { name: "Photo order" }).getByRole("button", { name: /^Photo/ });
  const strip = page.locator("div.fade-ends-x-from", { has: page.getByRole("list", { name: "Photo order" }) });
  const fade = () =>
    strip.evaluate((el) =>
      ["--sg-fade-start", "--sg-fade-end"].map((name) =>
        Number.parseFloat(getComputedStyle(el).getPropertyValue(name)),
      ),
    );
  await expect(photos).toHaveCount(1);
  expect(await fade()).toEqual([0, 0]);

  for (let more = 0; more < 13; more++) await putPhoto(page, itemId);
  await page.reload();
  await expect(photos).toHaveCount(14);
  // The add tiles lead, clear of any fade.
  await expect.poll(fade).toEqual([0, 32]);

  // The first photo that is partly past the edge scrolls clear of the fade as it is picked.
  const cut = await photos.evaluateAll((all) => {
    const edge = all[0]?.closest(".fade-ends-x-from")?.getBoundingClientRect().right ?? 0;
    return all.findIndex((photo) => photo.getBoundingClientRect().right > edge - 32);
  });
  await photos.nth(cut).evaluate((photo: HTMLElement) => photo.click());
  await expect
    .poll(() =>
      photos.nth(cut).evaluate((photo) => {
        const edge = photo.closest(".fade-ends-x-from")?.getBoundingClientRect().right ?? 0;
        return edge - photo.getBoundingClientRect().right;
      }),
    )
    .toBeGreaterThanOrEqual(35);

  // The add tiles are partly past the start now, and not faded.
  expect(await fade()).toEqual([0, 32]);

  await strip.evaluate((el) => el.scrollTo({ left: el.scrollWidth, behavior: "instant" }));
  await expect.poll(fade).toEqual([32, 0]);
});
