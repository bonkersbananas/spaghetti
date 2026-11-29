import { expect, test } from "@playwright/test";
import { signIn } from "./helpers.ts";

/** Actions a screen offers by key or button are in the ⌘K palette on that screen too, with their key beside them. */
test.skip(({ isMobile }) => isMobile, "Phones have no palette");

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

/** Opens ⌘K and finds the entry, trying again while the screen is still registering what it offers. */
async function entryFor(page: import("@playwright/test").Page, name: RegExp) {
  const entry = palette(page).getByRole("option", { name });
  await expect(async () => {
    await page.keyboard.press("Control+k");
    await expect(palette(page)).toBeVisible();
    try {
      await expect(entry).toBeVisible({ timeout: 1500 });
    } catch (error) {
      await page.keyboard.press("Escape");
      await expect(palette(page)).toHaveCount(0);
      throw error;
    }
  }).toPass({ timeout: 20_000 });
  return entry;
}

const palette = (page: import("@playwright/test").Page) => page.getByRole("dialog", { name: "Command palette" });

test("Pantry's palette offers Add a spool, with its key, and runs it", async ({ page }) => {
  await page.goto("/pantry");
  const entry = await entryFor(page, /Add a spool/);
  await expect(entry).toContainText("N");
  await entry.click();
  await expect(page.getByRole("dialog", { name: "New spool" })).toBeVisible();
});

test("Builds' palette offers New build, with its key", async ({ page }) => {
  await page.goto("/builds");
  const entry = await entryFor(page, /New build/);
  await expect(entry).toContainText("N");
});

test("Shopping's palette shows the key of Add something to buy, and Match prices when there are prices to match", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  await expect(field).toBeVisible();
  const add = await entryFor(page, /Add something to buy/);
  await expect(add).toContainText("N");
  await page.keyboard.press("Escape");
  await expect(palette(page)).toHaveCount(0);

  await field.fill("PLA Basic green");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("button", { name: "Match prices" })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Control+k");
  await palette(page)
    .getByRole("option", { name: /Match prices/ })
    .click();
  await expect(page.getByRole("dialog", { name: "Match prices" })).toBeVisible();
});
