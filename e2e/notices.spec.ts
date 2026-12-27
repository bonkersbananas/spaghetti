import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/** The words of small notices: the offline strip's a lone setting, and the Start building toast. */
const headers = (page: Page) => ({ Origin: new URL(page.url()).origin });

test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("a build that worked with one change, a brim, says it as a phrase", async ({ page }) => {
  await signIn(page);
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Cookie stamp", stage: "building" },
  });
  for (const [outcome, ago, settings] of [
    ["failed", 5, {}],
    ["success", 4, { brim: true }],
    ["failed", 1, {}],
  ] as const) {
    await page.request.post(`/api/items/${id}/attempts`, {
      headers: headers(page),
      data: { id: crypto.randomUUID(), outcome, printedAt: Date.now() - ago * 86_400_000, note: "", settings },
    });
  }
  await page.goto(`/builds/${id}`);
  const worked = page.getByRole("region", { name: "What worked" });
  await expect(worked).toContainText("Added a brim");
  await expect(worked.getByText("brim", { exact: true })).toHaveCount(0);
});

test("Start building says it took the idea off Up next in words @phone", async ({ page, isMobile }) => {
  await signIn(page);
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Fusilli hook", stage: "idea" },
  });
  await page.request.patch(`/api/items/${id}`, { headers: headers(page), data: { upNext: true } });
  await page.goto(`/ideas/${id}`);
  await page.getByRole("button", { name: "Start building" }).first().click();
  await expect(page.getByText("Started building")).toBeVisible();
  await expect(page.getByText("Taken off Up next.")).toBeVisible();
  await expect(page.getByText("Off Up next.", { exact: true })).toHaveCount(0);
  // Set as the rest of the app is: sonner's own styles come after ours in the page.
  const toaster = page.locator("[data-sonner-toaster]");
  for (const words of [page.getByText("Taken off Up next."), page.getByRole("button", { name: "Undo" })])
    expect(await words.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/^"?Figtree/);
  expect(await toaster.evaluate((el) => getComputedStyle(el).zIndex)).toBe("100");
  if (!isMobile) expect(await toaster.evaluate((el: HTMLElement) => el.offsetWidth)).toBe(352);
});
