import { expect, type Page, test } from "@playwright/test";
import { addWeeks, mondayOf, startOfZonedDay, zonedParts } from "../src/shared/week.ts";
import { recently } from "./clock.ts";
import { clearIdeas, signIn } from "./helpers";

const DAY = 86_400_000;
const MODEL = "https://makerworld.com/en/models/487213-drawer-bins";

async function seed(page: Page, ideas: Array<{ title: string; createdAt: number; note?: string }>) {
  const origin = new URL(page.url()).origin;
  for (const idea of ideas) {
    const response = await page.request.post("/api/items", {
      headers: { Origin: origin },
      data: { id: crypto.randomUUID(), ...idea },
    });
    expect(response.ok()).toBe(true);
  }
}

// A group is named by its heading, which says its count after the name ("Last week 1").
const group = (page: Page, name: string) => page.getByRole("region", { name: new RegExp(`^${name}( \\d+)?$`) });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("@phone the inbox is in time: a card for two days ago, a tile under last week, an older month that folds and opens, and a filter that empties a group", async ({
  page,
}) => {
  const now = Date.now();
  // Last week's Wednesday at noon in Stockholm: in last week whatever day it is now, and more than three days ago.
  const lastWednesday = startOfZonedDay(addWeeks(mondayOf(now), -1)) + 2 * DAY + 12 * 3_600_000;
  // Ten weeks back: an earlier month than last week's, with a label of its own.
  const old = now - 70 * DAY;
  const p = zonedParts(old);
  const oldMonth = new Date(Date.UTC(p.year, p.month - 1, 15)).toLocaleString("en-US", {
    timeZone: "UTC",
    month: "long",
    ...(p.year === zonedParts(now).year ? {} : { year: "numeric" }),
  });
  await seed(page, [
    { title: "Two days ago", createdAt: recently(2 * DAY) },
    { title: "Last week's model", createdAt: lastWednesday, note: MODEL },
    ...Array.from({ length: 16 }, (_, n) => ({ title: `Old idea ${n}`, createdAt: old - n * 60_000 })),
  ]);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();

  // One section for the inbox, the groups inside it as h3s.
  await expect(page.getByRole("heading", { level: 2, name: "All ideas" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 3, name: new RegExp(`^${oldMonth}`) })).toBeVisible();

  // Two days old: a full card (cards say when: "2 days ago"); ten days or so old: a tile (no time on it).
  const recent = page.getByRole("list", { name: "Ideas" }).getByRole("link", { name: /Two days ago/ });
  await expect(recent).toContainText("2 days ago");
  const lastWeek = group(page, "Last week").getByRole("link", { name: /Last week's model/ });
  await expect(lastWeek).toBeVisible();
  await expect(lastWeek).not.toContainText("ago");

  // The older month shows a few rows and a fold; opening it shows all sixteen, in place.
  const desktop = (page.viewportSize()?.width ?? 0) >= 768;
  const month = group(page, oldMonth);
  const links = month.getByRole("link");
  await expect(links).toHaveCount(desktop ? 12 : 9);
  await month.getByRole("button", { name: new RegExp(`^See all 16 from ${oldMonth.toLowerCase()}`) }).click();
  await expect(links).toHaveCount(16);
  await expect(month.getByRole("button", { name: /^See all/ })).toHaveCount(0);

  // "Has a model" narrows every group: the month with no model leaves, last week's stays.
  await page.getByRole("button", { name: /^Has a model/ }).click();
  await expect(group(page, "Last week").getByRole("link")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 3, name: new RegExp(`^${oldMonth}`) })).toHaveCount(0);
  await expect(page.getByRole("heading", { level: 3, name: /^This week/ })).toHaveCount(0);
  await page.getByRole("button", { name: /^Has a model/ }).click();
  await expect(page.getByRole("heading", { level: 3, name: new RegExp(`^${oldMonth}`) })).toBeVisible();
});

test("@phone a tile opens its idea, and its menu deletes it with an Undo that puts it back", async ({ page }) => {
  const old = Date.now() - 40 * DAY;
  await seed(page, [
    { title: "Fresh one", createdAt: recently(60_000) },
    { title: "Tiled one", createdAt: old, note: MODEL },
  ]);
  await page.reload();
  const tile = page.getByRole("list", { name: "Ideas" }).getByRole("link", { name: /Tiled one/ });
  await expect(tile).toBeVisible();
  // The model sticker is on the tile, small.
  await expect(tile.getByText("Ready to print, model on MakerWorld")).toBeAttached();

  const options = page.getByRole("button", { name: /Options for Tiled one/ });
  await options.click();
  await page.getByRole("button", { name: "Delete idea" }).click();
  await expect(page.getByText("Idea deleted")).toBeVisible();
  await expect(tile).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(tile).toBeVisible();

  await tile.click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Tiled one");
});

test("J and K walk cards and tiles in page order", async ({ page, isMobile }) => {
  test.skip(isMobile, "J and K are a keyboard's");
  await seed(page, [
    { title: "Newest card", createdAt: recently(60_000) },
    { title: "Old tile", createdAt: Date.now() - 40 * DAY },
  ]);
  await page.reload();
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link")).toHaveCount(2);
  await page.keyboard.press("j");
  await expect(page.locator(":focus")).toContainText("Newest card");
  await page.keyboard.press("j");
  await expect(page.locator(":focus")).toContainText("Old tile");
  await page.keyboard.press("k");
  await expect(page.locator(":focus")).toContainText("Newest card");
});
