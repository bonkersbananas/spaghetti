import { expect, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

test.skip(({ viewport }) => (viewport?.width ?? 0) < 768, "Keyboard focus is a desktop thing");

test.beforeEach(async ({ page }) => {
  await signIn(page);
  // The worker's server is shared with the specs that ran before: an idea one of them left with a model puts the
  // "Has a model" chips in front of the cards, and the next Tab after the skip link is a chip (CI, Dec 3).
  await clearIdeas(page);
});

test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

const create = async (page: import("@playwright/test").Page, title: string) => {
  const id = crypto.randomUUID();
  const response = await page.request.post("/api/items", {
    headers: { Origin: new URL(page.url()).origin },
    data: { id, title },
  });
  expect(response.ok()).toBe(true);
  return id;
};

// The page takes focus only when the app asks (a permanent tabindex would catch taps), so a test asks the same way.
const focusPage = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const main = document.querySelector("main") as HTMLElement;
    main.tabIndex = -1;
    main.focus();
  });

test("the first Tab offers to skip the sidebar, and the next Tab is in the page", async ({ page }) => {
  await create(page, "Skippable");
  await page.goto("/ideas");
  const card = page.getByRole("list", { name: "Ideas" }).getByRole("link").first();
  await expect(card).toBeVisible();
  await page.waitForTimeout(500);
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: "Skip to content" });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(card).toBeFocused();
});

test("focus lands in the page after moving: opening an idea, going back, a section shortcut", async ({ page }) => {
  await create(page, "Wanders");
  await page.goto("/ideas");
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link").first()).toBeVisible();
  await page.waitForTimeout(500);
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/ideas\/[0-9a-f-]+$/);
  await expect(page.locator("main")).toBeFocused();

  await page.keyboard.press("Escape");
  await expect(page).toHaveURL(/\/ideas$/);
  // Back on the list, the card that was opened has focus again.
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link").first()).toBeFocused();

  await page.keyboard.press("g");
  await page.keyboard.press("j");
  await expect(page).toHaveURL(/\/journal$/);
  await expect(page.locator("main")).toBeFocused();
});

test("deleting an idea with Delete, then Undo, never leaves focus on the page's body", async ({ page }) => {
  const id = await create(page, "Goes and comes back");
  await page.goto(`/ideas/${id}`);
  await expect(page.locator("main")).toBeVisible();
  await page.waitForTimeout(500);
  // Out of the note field, onto the page itself.
  await focusPage(page);
  await page.keyboard.press("Control+Backspace");
  await page.keyboard.press("Control+Backspace");
  await expect(page).toHaveURL(/\/ideas$/);
  await expect(page.locator("main")).toBeFocused();

  await page.getByRole("button", { name: "Undo" }).first().click();
  await expect(
    page.getByRole("list", { name: "Ideas" }).getByRole("link", { name: /Goes and comes back/ }),
  ).toBeVisible();
  // Tab goes on from the page, not from the top of the sidebar.
  await focusPage(page);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link").first()).toBeFocused();
});

test("an idea deleted while the list's answer is on its way stays off the list, and focus reaches the page", async ({
  page,
}) => {
  const id = await create(page, "Gone for good");
  // The list is asked for while the page is open (the app warms it up when idle): its answer is made before the delete
  // and held back until the delete has been sent, so it still has the idea in it when it arrives.
  let deleteSent!: () => void;
  const sent = new Promise<void>((resolve) => {
    deleteSent = resolve;
  });
  let held!: () => void;
  const heldOne = new Promise<void>((resolve) => {
    held = resolve;
  });
  let first = true;
  await page.route("**/api/items?stage=idea&archived=include", async (route) => {
    if (!first) return route.fallback();
    first = false;
    const response = await route.fetch();
    held();
    await sent;
    await route.fulfill({ response });
  });
  await page.goto(`/ideas/${id}`);
  await expect(page.locator("main")).toBeVisible();
  await heldOne;
  await focusPage(page);
  page.on("request", (request) => request.method() === "DELETE" && request.url().endsWith(id) && deleteSent());
  await page.keyboard.press("Control+Backspace");
  await page.keyboard.press("Control+Backspace");
  await expect(page).toHaveURL(/\/ideas$/);
  // Not on the list for a moment after it was deleted, whatever the list's answer said, nor holding the focus.
  await expect(page.locator("main")).toBeFocused({ timeout: 2500 });
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link", { name: /Gone for good/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo" }).first()).toBeVisible();
});

test("backing out of 'Delete this idea?' puts focus back on the trash can", async ({ page }) => {
  const id = await create(page, "Kept after all");
  await page.goto(`/ideas/${id}`);
  await expect(page.locator("main")).toBeVisible();
  await page.waitForTimeout(500);
  await focusPage(page);
  const trash = page.getByRole("button", { name: "Delete idea" });
  // Escape: the question goes, focus returns to where it began, and a second Escape is the page's own (back).
  await page.keyboard.press("Control+Backspace");
  await expect(page.getByRole("button", { name: "Delete", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(trash).toBeFocused();
  await expect(page).toHaveURL(new RegExp(`/ideas/${id}$`));
  // Keep, by keyboard, the same.
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Keep" }).focus();
  await page.keyboard.press("Enter");
  await expect(trash).toBeFocused();
});

test("the sidebar link of the page you're on still shows a focus ring", async ({ page }) => {
  await page.goto("/ideas");
  const current = page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: /^Ideas/ });
  await expect(current).toBeVisible();
  await page.waitForTimeout(500);
  for (let tab = 0; tab < 12; tab++) {
    await page.keyboard.press("Tab");
    if (await current.evaluate((link) => link === document.activeElement)) break;
  }
  await expect(current).toBeFocused();
  // The ring is a 4 px spread shadow; the current link's own soft shadow must not replace it.
  await expect.poll(() => current.evaluate((link) => getComputedStyle(link).boxShadow)).toContain("0px 0px 0px 4px");
});

test("a capture saved from the keyboard gives focus back to the page it was opened over", async ({ page }) => {
  await create(page, "Opened over");
  await page.goto("/ideas");
  await expect(page.getByRole("list", { name: "Ideas" }).getByRole("link").first()).toBeVisible();
  await page.waitForTimeout(500);
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/ideas\/[0-9a-f-]+$/);
  await expect(page.locator("main")).toBeFocused();

  // The page took focus only for a moment (no tabindex to come back to): the sheet closing must ask again.
  await page.keyboard.press("c");
  const note = page.getByRole("dialog").getByRole("textbox", { name: "Note" });
  await expect(note).toBeFocused();
  await note.fill("Saved from the keyboard");
  await page.keyboard.press("Control+Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("main")).toBeFocused();
});
