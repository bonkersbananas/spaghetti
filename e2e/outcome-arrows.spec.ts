import { expect, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers.ts";

/** "How did it go?": the arrow keys move between Worked, Partly and Spaghetti, as Tab does; Enter picks. */

test.beforeEach(async ({ page }) => signIn(page));
test.afterEach(async ({ page }) => clearIdeas(page));

test("the arrow keys walk the outcome tiles and only Enter or Space answers", async ({ page }) => {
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

  await worked.focus();
  await page.keyboard.press("ArrowRight");
  await expect(partly).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(spaghetti).toBeFocused();
  // Wraps at the ends, and the other direction walks back.
  await page.keyboard.press("ArrowRight");
  await expect(worked).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(spaghetti).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(partly).toBeFocused();
  // Moving never answers.
  await expect(sheet.getByRole("radio", { checked: true })).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(partly).toBeChecked();
});
