import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

const DAY = 24 * 60 * 60 * 1000;
const origin = (page: Page) => new URL(page.url()).origin;
const jpeg = readFileSync("e2e/fixtures/tugboat.jpg");

async function makeIdea(page: Page, fields: { title: string; note?: string; tags?: string[]; createdAt?: number }) {
  const id = crypto.randomUUID();
  const response = await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, note: "", createdAt: Date.now() - 40 * DAY, ...fields },
  });
  expect(response.ok()).toBe(true);
  return id;
}

const tagsOnServer = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/items/${id}`)).json()).item.tags as string[];

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("offers a tag the idea's words name: one tap takes it, the cross puts it away for good", async ({ page }) => {
  await makeIdea(page, { title: "Spice rack", tags: ["Kitchen"] });
  const knob = await makeIdea(page, { title: "Oven knob", note: "For the kitchen, 6 mm D-shaft" });
  const lid = await makeIdea(page, { title: "Jar lid", note: "Kitchen jar, 70 mm" });
  await page.goto(`/ideas/${knob}`);
  // Offered, never applied by itself.
  await page.getByRole("button", { name: "Add tag Kitchen, suggested" }).click();
  await expect(page.getByRole("button", { name: "Take off Kitchen" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add tag Kitchen, suggested" })).toHaveCount(0);
  await expect.poll(() => tagsOnServer(page, knob)).toEqual(["Kitchen"]);

  await page.goto(`/ideas/${lid}`);
  await page.getByRole("button", { name: "Not Kitchen" }).click();
  await expect(page.getByText("Won't suggest Kitchen here")).toBeVisible();
  await expect(page.getByRole("button", { name: "Add tag Kitchen, suggested" })).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Jar lid");
  await expect(page.getByRole("button", { name: "Add tag Kitchen, suggested" })).toHaveCount(0);
  expect(await tagsOnServer(page, lid)).toEqual([]);
});

test("at an event, the next capture offers the tag of the one just before", async ({ page }) => {
  await makeIdea(page, { title: "Badge holder", tags: ["40C3"], createdAt: Date.now() - 20 * 60_000 });
  await page.goto("/ideas");
  await expect(page.getByText("Badge holder", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "New idea" }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("textbox", { name: "Note" }).fill("Diffuser for the badge");
  await sheet.getByRole("button", { name: "Add tag 40C3, suggested" }).click();
  await expect(sheet.getByRole("button", { name: "Take off 40C3" })).toBeVisible();
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toHaveCount(0);
  await expect
    .poll(async () => {
      const items = (await (await page.request.get("/api/items?stage=idea")).json()).items as Array<{
        title: string | null;
        note: string;
        tags: string[];
      }>;
      return items.find((item) => item.note.startsWith("Diffuser"))?.tags;
    })
    .toEqual(["40C3"]);
});

test("Claude offers a tag from the photo, with its sparkle and why", async ({ page }) => {
  // Weeks apart, so the burst offers nothing and the offer is Claude's.
  await makeIdea(page, { title: "Badge holder", tags: ["40C3"], createdAt: Date.now() - 60 * DAY });
  const id = await makeIdea(page, { title: "Clip for the lanyard" });
  const put = await page.request.put(`/api/items/${id}/photos/${crypto.randomUUID()}`, {
    headers: { Origin: origin(page) },
    multipart: {
      width: "400",
      height: "300",
      color: "#8a7766",
      position: "0",
      large: { name: "l.jpg", mimeType: "image/jpeg", buffer: jpeg },
      thumb: { name: "t.jpg", mimeType: "image/jpeg", buffer: jpeg },
    },
  });
  expect(put.ok()).toBe(true);
  await expect
    .poll(async () => (await (await page.request.get(`/api/items/${id}`)).json()).item.tagOffers, { timeout: 15_000 })
    .toEqual([{ label: "40C3", why: "the 40C3 logo printed on the lanyard" }]);
  await page.goto(`/ideas/${id}`);
  const offer = page.getByRole("button", { name: "Add tag 40C3, suggested" });
  await expect(offer).toHaveAttribute("title", /Claude saw it in the photo/);
  await offer.click();
  await expect.poll(() => tagsOnServer(page, id)).toEqual(["40C3"]);
});

test("taking the first of two offers moves neither the second nor the chips under them @phone", async ({ page }) => {
  await makeIdea(page, { title: "Spice rack", tags: ["Kitchen"], createdAt: Date.now() - 60 * DAY });
  await makeIdea(page, { title: "Pen cup", tags: ["Desk"], createdAt: Date.now() - 70 * DAY });
  const id = await makeIdea(page, { title: "Timer stand", note: "For the kitchen or the desk" });
  await page.goto(`/ideas/${id}`);
  const first = page.getByRole("button", { name: "Add tag Desk, suggested" });
  const second = page.getByRole("button", { name: "Add tag Kitchen, suggested" });
  const row = page.getByRole("group", { name: "About this idea" });
  await expect(second).toBeVisible();
  const before = { second: await second.boundingBox(), row: await row.boundingBox() };
  await first.click();
  await expect(page.getByRole("button", { name: "Take off Desk" })).toBeVisible();
  const after = { second: await second.boundingBox(), row: await row.boundingBox() };
  expect(Math.abs((after.second?.x ?? 0) - (before.second?.x ?? 0))).toBeLessThan(1);
  expect(Math.abs((after.second?.y ?? 0) - (before.second?.y ?? 0))).toBeLessThan(1);
  expect(Math.abs((after.row?.y ?? 0) - (before.row?.y ?? 0))).toBeLessThan(1);
});

test("a suggestion dismissed in capture isn't offered again on the idea", async ({ page }) => {
  await makeIdea(page, { title: "Spice rack", tags: ["Kitchen"], createdAt: Date.now() - 60 * DAY });
  await page.goto("/ideas");
  await expect(page.getByText("Spice rack", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "New idea" }).first().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("textbox", { name: "Note" }).fill("Lid for the kitchen jar");
  await sheet.getByRole("button", { name: "Not Kitchen" }).click();
  await expect(sheet.getByRole("button", { name: "Add tag Kitchen, suggested" })).toHaveCount(0);
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toHaveCount(0);
  let id = "";
  await expect
    .poll(async () => {
      const items = (await (await page.request.get("/api/items?stage=idea")).json()).items as Array<{
        id: string;
        note: string;
        dismissedTags: string[];
      }>;
      const made = items.find((item) => item.note.startsWith("Lid for"));
      id = made?.id ?? "";
      return made?.dismissedTags;
    })
    .toEqual(["kitchen"]);
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("group", { name: "About this idea" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add tag Kitchen, suggested" })).toHaveCount(0);
});
