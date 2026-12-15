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
const inbox = (page: Page) => page.getByRole("list", { name: "Ideas" });

/** Ten weeks back: an earlier month than last week's, with a label of its own, and sixteen ideas in it. */
async function seedOldMonth(page: Page) {
  const old = Date.now() - 70 * DAY;
  await seed(
    page,
    Array.from({ length: 16 }, (_, n) => ({ title: `Old idea ${n}`, createdAt: old - n * 60_000 })),
  );
  const p = zonedParts(old);
  return new Date(Date.UTC(p.year, p.month - 1, 15)).toLocaleString("en-US", {
    timeZone: "UTC",
    month: "long",
    ...(p.year === zonedParts(Date.now()).year ? {} : { year: "numeric" }),
  });
}

const tilesShown = (page: Page) => ((page.viewportSize()?.width ?? 0) >= 768 ? 12 : 9);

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
  await seed(page, [
    { title: "Two days ago", createdAt: now - 2 * DAY },
    { title: "Last week's model", createdAt: lastWednesday, note: MODEL },
  ]);
  const oldMonth = await seedOldMonth(page);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();

  // The newest cards have no heading; the groups after them are the page's h2s (nothing is in Up next).
  await expect(page.getByRole("heading", { level: 2, name: new RegExp(`^${oldMonth}`) })).toBeVisible();

  // Two days old: a full card (cards say when: "2 days ago"); a week or so old: a tile (no time on it).
  const recent = inbox(page).getByRole("link", { name: /Two days ago/ });
  await expect(recent).toContainText("2 days ago");
  const lastWeek = group(page, "Last week").getByRole("link", { name: /Last week's model/ });
  await expect(lastWeek).toBeVisible();
  await expect(lastWeek).not.toContainText("ago");

  // The older month shows a few rows and a fold that says what it adds; opening it shows all sixteen, in place.
  const month = group(page, oldMonth);
  const links = month.getByRole("link");
  await expect(links).toHaveCount(tilesShown(page));
  await month.getByRole("button", { name: `${16 - tilesShown(page)} more from ${oldMonth}` }).click();
  await expect(links).toHaveCount(16);
  await expect(month.getByRole("button", { name: /more from/ })).toHaveCount(0);

  // "Has a model" narrows every group: the month with no model leaves, last week's stays.
  await page.getByRole("button", { name: /^Has a model/ }).click();
  await expect(group(page, "Last week").getByRole("link")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 2, name: new RegExp(`^${oldMonth}`) })).toHaveCount(0);
  await page.getByRole("button", { name: /^Has a model/ }).click();
  await expect(page.getByRole("heading", { level: 2, name: new RegExp(`^${oldMonth}`) })).toBeVisible();
});

test("@phone a fold stays open, and the idea you opened from it is in view, when you come back", async ({ page }) => {
  const oldMonth = await seedOldMonth(page);
  await page.reload();
  const month = group(page, oldMonth);
  await month.getByRole("button", { name: /more from/ }).click();
  const last = month.getByRole("link", { name: /Old idea 15/ });
  await last.scrollIntoViewIfNeeded();
  await last.click();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Old idea 15");
  await page.goBack();
  await expect(month.getByRole("link")).toHaveCount(16);
  await expect(month.getByRole("link", { name: /Old idea 15/ })).toBeInViewport();
});

test("@phone every idea from this week is a card, however many, with no 'Earlier this week' group", async ({
  page,
}) => {
  const now = Date.now();
  // This week's Monday, 12:00 Stockholm, is this week whatever day it is; ten more today.
  const monday = startOfZonedDay(mondayOf(now)) + 12 * 3_600_000;
  const mondaysIdea = Math.min(monday, now - 60_000);
  await seed(page, [
    { title: "Monday's idea", createdAt: mondaysIdea },
    ...Array.from({ length: 10 }, (_, n) => ({ title: `Today ${n}`, createdAt: now - (n + 1) * 60_000 })),
  ]);
  await page.reload();
  // A card from today says how long ago; one from an earlier day of a busy week sits under its day's name (decision
  // 0102) and says its time of day ("11:00 AM"): which it is depends on the weekday the suite runs on.
  const card = inbox(page).getByRole("link", { name: /Monday's idea/ });
  const dayOf = (time: number) => {
    const { year, month, day } = zonedParts(time);
    return `${year}-${month}-${day}`;
  };
  if (dayOf(mondaysIdea) === dayOf(now)) await expect(card).toContainText("ago");
  else {
    await expect(card).toContainText(/\d{1,2}:\d{2}\s?[AP]M/);
    await expect(card).not.toContainText("ago");
    // Under its day's name: "Yesterday" on a Tuesday, "Monday" after that.
    await expect(
      page.getByRole("region", { name: /^(Yesterday|Monday)/ }).getByRole("link", { name: /Monday's idea/ }),
    ).toBeVisible();
  }
  await expect(inbox(page).getByRole("link")).toHaveCount(11);
  await expect(page.getByRole("heading", { name: /this week/i })).toHaveCount(0);
});

test("opening a fold puts the focus on the first tile it added, and J goes on from there", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "J and K are a keyboard's");
  const oldMonth = await seedOldMonth(page);
  await page.reload();
  const month = group(page, oldMonth);
  await month.getByRole("button", { name: /more from/ }).focus();
  await page.keyboard.press("Enter");
  await expect(month.getByRole("link")).toHaveCount(16);
  await expect(page.locator(":focus")).toContainText(`Old idea ${tilesShown(page)}`);
  await page.keyboard.press("j");
  await expect(page.locator(":focus")).toContainText(`Old idea ${tilesShown(page) + 1}`);
});

test("the filter draws the groups anew: no card slides to its place", async ({ page }) => {
  await seed(page, [
    { title: "With a model", createdAt: recently(60_000), note: MODEL },
    { title: "Without", createdAt: recently(120_000) },
  ]);
  await page.reload();
  await expect(inbox(page).getByRole("link")).toHaveCount(2);
  await page.getByRole("button", { name: /^Needs designing/ }).click();
  await expect(inbox(page).getByRole("link")).toHaveCount(1);
  // Reflow's layout animation would leave a transform on the card for a moment; a new Reflow draws it at rest.
  const transform = await inbox(page)
    .getByRole("listitem")
    .first()
    .evaluate((li) => getComputedStyle(li).transform);
  expect(transform === "none" || transform === "matrix(1, 0, 0, 1, 0, 0)").toBe(true);
});

test("@phone a tile opens its idea; its menu is a right click or a hold, not a dot on a touch screen, and deletes with an Undo", async ({
  page,
  isMobile,
}) => {
  const old = Date.now() - 40 * DAY;
  await seed(page, [
    { title: "Fresh one", createdAt: recently(60_000) },
    { title: "Tiled one", createdAt: old, note: MODEL },
  ]);
  await page.reload();
  const tile = inbox(page).getByRole("link", { name: /Tiled one/ });
  await expect(tile).toBeVisible();
  // The model has no sticker on a tile: the filter says it.
  await expect(tile.getByText("Ready to print")).toHaveCount(0);
  const item = tile.locator("xpath=ancestor::li[1]");
  const options = item.getByRole("button", { name: /Options for Tiled one/ });

  if (isMobile) {
    // No dot at all; a real touch hold opens the sheet.
    await expect(options).toHaveCount(0);
    const box = await tile.boundingBox();
    if (!box) throw new Error("No tile");
    const session = await page.context().newCDPSession(page);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 3, id: 1 };
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await page.waitForTimeout(700);
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.getByRole("dialog", { name: "Tiled one" })).toBeVisible();
  } else {
    // With a mouse the dot is there on hover or focus, and a right click does what it does.
    await expect(options).toBeAttached();
    await tile.click({ button: "right" });
    await expect(page.getByRole("button", { name: "Delete idea" })).toBeVisible();
  }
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
  await expect(inbox(page).getByRole("link")).toHaveCount(2);
  await page.keyboard.press("j");
  await expect(page.locator(":focus")).toContainText("Newest card");
  await page.keyboard.press("j");
  await expect(page.locator(":focus")).toContainText("Old tile");
  await page.keyboard.press("k");
  await expect(page.locator(":focus")).toContainText("Newest card");
});

test("U on an Up next card that goes back into a folded month opens the fold and keeps the focus on it", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "U is a keyboard's");
  const oldMonth = await seedOldMonth(page);
  const { items } = await (await page.request.get("/api/items")).json();
  const last = items.find((item: { title: string }) => item.title === "Old idea 15");
  await page.request.patch(`/api/items/${last.id}`, {
    headers: { Origin: new URL(page.url()).origin },
    data: { upNext: true },
  });
  await page.reload();
  const queued = page.getByRole("list", { name: "Up next" }).getByRole("link", { name: /Old idea 15/ });
  await queued.focus();
  await page.keyboard.press("u");
  const month = group(page, oldMonth);
  await expect(month.getByRole("link")).toHaveCount(16);
  await expect(page.locator(":focus")).toContainText("Old idea 15");
  await expect(month.getByRole("link", { name: /Old idea 15/ })).toBeFocused();
});

// Small older months share a row from md: a month of one, two or three ideas is as wide as its tiles (never under two
// columns, so its heading fits), and the next small month sits beside it instead of under it.
test("small older months share a row on a laptop, a big one keeps its own, and a phone stacks them", async ({
  page,
  isMobile,
}) => {
  const here = zonedParts(Date.now());
  // The 15th, noon, of the months 2, 3, 4 and 5 back: always older than last week, never two to a month by accident.
  const middle = (back: number) => Date.UTC(here.year, here.month - 1 - back, 15, 12);
  await seed(page, [
    { title: "One in the first month", createdAt: middle(2) },
    { title: "One in the second month", createdAt: middle(3) },
    { title: "One in the third month", createdAt: middle(4) },
    ...Array.from({ length: 4 }, (_, n) => ({ title: `Four ${n}`, createdAt: middle(5) - n * 60_000 })),
  ]);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  const headings = page.getByRole("heading", { level: 2 }).filter({ hasText: /\d$/ });
  await expect(headings).toHaveCount(4);
  const boxes = await headings.evaluateAll((els) =>
    els.map((el) => {
      const { top, left } = el.getBoundingClientRect();
      return { top: Math.round(top), left: Math.round(left), text: el.textContent };
    }),
  );
  const [first, second, third, big] = boxes as Array<{ top: number; left: number; text: string }>;
  if (!first || !second || !third || !big) throw new Error("four months expected");
  if (isMobile) {
    // One column of groups, as before: each month under the one before.
    expect(second.top).toBeGreaterThan(first.top);
    expect(second.left).toBe(first.left);
    expect(third.top).toBeGreaterThan(second.top);
  } else {
    // The three one-idea months share a row (a tile and an empty column each, of six at 1440 px), their headings level and apart.
    expect(second.top).toBe(first.top);
    expect(third.top).toBe(first.top);
    expect(second.left).toBeGreaterThan(first.left + 100);
    expect(third.left).toBeGreaterThan(second.left + 100);
    // Exactly one empty column between them: the same step from one to the next.
    expect(Math.abs(second.left - first.left - (third.left - second.left))).toBeLessThanOrEqual(1);
    // The big month starts a row of its own, at the page's left edge.
    expect(big.top).toBeGreaterThan(first.top + 100);
    expect(big.left).toBe(first.left);
  }
});

test("at 768 px three one-idea months fill five columns and no heading runs past the page", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop layout");
  await page.setViewportSize({ width: 768, height: 900 });
  const here = zonedParts(Date.now());
  const middle = (back: number) => Date.UTC(here.year, here.month - 1 - back, 15, 12);
  await seed(page, [
    { title: "One", createdAt: middle(2) },
    { title: "Two", createdAt: middle(3) },
    { title: "Three", createdAt: middle(4) },
  ]);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  const headings = page.getByRole("heading", { level: 2 }).filter({ hasText: /\d$/ });
  await expect(headings).toHaveCount(3);
  const right = await headings.evaluateAll((els) => els.map((el) => el.getBoundingClientRect().right));
  const tops = await headings.evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().top)));
  expect(tops[1]).toBe(tops[0]);
  expect(tops[2]).toBe(tops[0]);
  for (const edge of right) expect(edge).toBeLessThanOrEqual(768);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
