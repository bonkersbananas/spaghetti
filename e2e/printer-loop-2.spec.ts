import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers.ts";

/**
 * The daily printer loop, walked again on good Wi-Fi (the second walk): each test pins a defect found on it.
 */

const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

async function build(page: Page, title: string) {
  const id = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title, stage: "building" },
  });
  expect(made.ok()).toBe(true);
  return id;
}

async function attempt(page: Page, itemId: string, data: Record<string, unknown> = {}) {
  const id = crypto.randomUUID();
  const made = await page.request.post(`/api/items/${itemId}/attempts`, {
    headers: { Origin: origin(page) },
    data: { id, settings: { estimatedMinutes: 90 }, ...data },
  });
  expect(made.ok()).toBe(true);
  return id;
}

test("a shortcut pressed right after Escape closes a sheet the note was typed in is not swallowed", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The keyboard is the desktop's");
  const id = await build(page, "Corner brace");
  await attempt(page, id, { printedAt: Date.now() - 20 * 60_000 });
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Corner brace");

  await page.keyboard.press("a");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  await page.keyboard.press("2");
  await expect(page.getByRole("textbox", { name: "Note" })).toBeFocused();
  await page.keyboard.type("Stringing on the thin walls");
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  // The field went with the sheet, on purpose: the next key is a shortcut, not a late letter of the note.
  await page.keyboard.press("a");
  await expect(sheet).toBeVisible({ timeout: 800 });
});

test("the Settings row of a new attempt keeps no empty room under it when nothing changed @phone", async ({ page }) => {
  const id = await build(page, "Phone stand");
  await attempt(page, id, { outcome: "success", printedAt: Date.now() - 3_600_000 });
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Phone stand");
  await page.getByRole("button", { name: /^Log (another try|attempt)/ }).click();
  const sheet = page.getByRole("dialog", { name: "Attempt 2" });
  const settings = sheet.getByRole("button", { name: /^Settings/ });
  await expect(settings).toContainText("Same as attempt 1");
  const room = await settings.evaluate(
    (button) => (button.parentElement?.getBoundingClientRect().height ?? 0) - button.getBoundingClientRect().height,
  );
  expect(room).toBeLessThan(2);
});

test("a print that comes off the bed arrives at the start of the Journal's row of prints, in sight @phone", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Now is the phone's Journal");
  const names = ["Gear one", "Gear two", "Gear three"];
  const attempts: string[] = [];
  for (const [index, name] of names.entries()) {
    const id = await build(page, name);
    attempts.push(await attempt(page, id, { printedAt: Date.now() - (10 + index) * 60_000 }));
  }
  await page.goto("/journal");
  const row = page.getByRole("region", { name: "On the bed" });
  await expect(row.getByRole("heading", { name: "Gear one" })).toBeVisible();
  await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBe(0);

  // The last one stops: it asks "how did it go?", so it leads the row.
  const ended = await page.request.patch(`/api/attempts/${attempts[2]}`, {
    headers: { Origin: origin(page) },
    data: { endedAt: Date.now() },
  });
  expect(ended.ok()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(row.getByRole("article").first().getByRole("heading")).toHaveText("Gear three");
  await expect(row.getByRole("heading", { name: "Gear three" })).toBeInViewport();
  expect(await row.evaluate((el) => el.scrollLeft)).toBe(0);
});
