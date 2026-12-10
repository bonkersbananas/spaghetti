import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

// Walking an event week with tags (40C3): what one person's haul of ideas must still do for the other.

const DAY = 24 * 60 * 60 * 1000;
const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("search finds every idea of a tag, folds them to a dozen and says how many there are", async ({ page }) => {
  for (let n = 1; n <= 15; n++) {
    const response = await page.request.post("/api/items", {
      headers: { Origin: origin(page) },
      data: { id: crypto.randomUUID(), title: `Badge ${n}`, note: "", createdAt: Date.now() - 40 * DAY, tags: ["EVT"] },
    });
    expect(response.ok()).toBe(true);
  }
  await page.goto("/search?q=evt");
  const ideas = page.getByRole("region", { name: "Ideas" });
  await expect(ideas.getByRole("heading", { name: /Ideas/ })).toContainText("15");
  await expect(ideas.getByRole("listitem")).toHaveCount(12);
  await ideas.getByRole("button", { name: "Show all 15" }).click();
  await expect(ideas.getByRole("listitem")).toHaveCount(15);
  await expect(ideas.getByRole("button", { name: /Show all/ })).toHaveCount(0);
});

test("search counts every build a word names, folds them to a dozen and opens the rest in place", async ({ page }) => {
  for (let n = 1; n <= 14; n++) {
    const id = crypto.randomUUID();
    const headers = { Origin: origin(page) };
    await page.request.post("/api/items", { headers, data: { id, title: `Crate ${n}`, note: "" } });
    await page.request.patch(`/api/items/${id}`, { headers, data: { stage: "building" } });
  }
  await page.goto("/search?q=crate");
  const builds = page.getByRole("region", { name: "Builds" });
  await expect(builds.getByRole("heading", { name: /Builds/ })).toContainText("14");
  await expect(builds.getByRole("listitem")).toHaveCount(12);
  const fold = builds.getByRole("button", { name: "Show all 14" });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  await expect(builds.getByRole("listitem")).toHaveCount(14);
});

test("a build's card says a change once: the chip, not the settings line again", async ({ page }) => {
  const headers = { Origin: origin(page) };
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id, title: "Brim twice", note: "" } });
  await page.request.patch(`/api/items/${id}`, { headers, data: { stage: "building" } });
  const attempts = [
    { outcome: "failed", settings: { bedTemperature: 55 } },
    { outcome: "success", settings: { bedTemperature: 55, brim: true } },
  ];
  for (const [index, attempt] of attempts.entries()) {
    const response = await page.request.post(`/api/items/${id}/attempts`, {
      headers,
      data: {
        id: crypto.randomUUID(),
        outcome: attempt.outcome,
        note: "",
        failureTags: [],
        settings: attempt.settings,
        printedAt: Date.now() - (2 - index) * 3_600_000,
      },
    });
    expect(response.ok()).toBe(true);
  }
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Brim twice");
  const card = page.locator("[data-attempt-id]").first();
  await expect(card.getByText("added a brim")).toBeVisible();
  await expect(card.getByText("bed 55 °C")).toBeVisible();
  // The chip says it; the line of settings under it doesn't repeat it as "brim".
  await expect(card.getByText(/^brim$/i)).toHaveCount(0);
  await expect(card.getByText(/brim/i)).toHaveCount(1);
  await page.request.delete(`/api/items/${id}`, { headers });
});
