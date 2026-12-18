import { expect, test } from "@playwright/test";
import { clearIdeas, rovingReady, signIn } from "./helpers.ts";

/** "How did it go?": the arrow keys move between Worked, Partly and Spaghetti, as Tab does; Enter picks. */

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => clearIdeas(page));

test("the arrow keys walk the outcome tiles as one Tab stop, and only Enter or Space answers", async ({ page }) => {
  const origin = new URL((await page.goto("/ideas"))?.url() ?? "").origin;
  const id = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  expect(
    (
      await page.request.post("/api/items", {
        headers: { Origin: origin },
        data: { id, title: `Arrows ${id.slice(0, 8)}`, stage: "building" },
      })
    ).ok(),
  ).toBe(true);
  expect(
    (
      await page.request.post(`/api/items/${id}/attempts`, {
        headers: { Origin: origin },
        data: { id: attemptId, printedAt: Date.now() - 3_600_000, endedAt: Date.now() - 1_800_000 },
      })
    ).ok(),
  ).toBe(true);
  await page.goto(`/builds/${id}?attempt=${attemptId}&finish=1`);
  const sheet = page.getByRole("dialog");
  const worked = sheet.getByRole("radio", { name: "Worked" });
  const partly = sheet.getByRole("radio", { name: "Partly" });
  const spaghetti = sheet.getByRole("radio", { name: "Spaghetti" });
  await expect(worked).toBeVisible();
  await rovingReady(worked);

  // One Tab stop for the three, as a radio group has: the first tile while none is picked.
  await expect(worked).toHaveAttribute("tabindex", "0");
  await expect(partly).toHaveAttribute("tabindex", "-1");
  await expect(spaghetti).toHaveAttribute("tabindex", "-1");

  await worked.focus();
  await page.keyboard.press("ArrowRight");
  await expect(partly).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(spaghetti).toBeFocused();
  // The ends hold (as every group of choices does), and the other way walks back.
  await page.keyboard.press("ArrowRight");
  await expect(spaghetti).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(partly).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(worked).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(partly).toBeFocused();
  // Moving never answers.
  await expect(sheet.getByRole("radio", { checked: true })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(partly).toBeChecked();
  // Picked, it is the Tab stop.
  await expect(partly).toHaveAttribute("tabindex", "0");
  await expect(worked).toHaveAttribute("tabindex", "-1");
});
