import { expect, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * Search counts every attempt it found, not the cap it once stopped at, and folds a long group to a dozen rows with
 * "Show all N". When words and filters together find nothing, the empty state names the filters too.
 */

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("a tag on more than thirty prints counts them all and folds to a dozen", async ({ page }) => {
  const origin = new URL(page.url()).origin;
  const headers = { Origin: origin };
  const itemId = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers,
    data: { id: itemId, title: "Hex earrings", stage: "building" },
  });
  expect(made.ok()).toBe(true);
  for (let n = 0; n < 34; n++) {
    const logged = await page.request.post(`/api/items/${itemId}/attempts`, {
      headers,
      data: {
        id: crypto.randomUUID(),
        outcome: "partial",
        failureTags: ["stringing"],
        printedAt: Date.now() - (n + 1) * 3_600_000,
        settings: {},
      },
    });
    expect(logged.ok()).toBe(true);
  }
  await page.goto("/search?tag=stringing");
  const group = page.getByRole("region", { name: "Attempts" });
  await expect(group.getByRole("button", { name: "Show all 34" })).toBeVisible();
  await expect(group.getByRole("listitem")).toHaveCount(12);
  await group.getByRole("button", { name: "Show all 34" }).click();
  await expect(group.getByRole("listitem")).toHaveCount(34);
});

test("words that the filters rule out say so", async ({ page }) => {
  await page.goto("/search?q=zzzzqx&material=PETG");
  await expect(
    page.getByText("Nothing matches that search with these filters. Clear them, or try another word."),
  ).toBeVisible();
  await page.goto("/search?q=zzzzqx");
  await expect(page.getByText("Nothing matches those words. Try the start of one, or another word.")).toBeVisible();
});

test("on a phone or tablet the empty search clears its filters from the empty state", async ({ page }) => {
  await page.setViewportSize({ width: 900, height: 900 });
  await page.goto("/search?q=zzzzqx&material=PETG");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page).toHaveURL(/\/search\?q=zzzzqx$/);
  await expect(page.getByText("Nothing matches those words. Try the start of one, or another word.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
});
