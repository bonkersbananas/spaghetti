import { expect, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

// A New Year gone by: the server takes no dates from the future, so these stand at the turn of 2025 to 2026.
test.use({ timezoneId: "Europe/Stockholm" });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});

test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("the Journal leads to last year while January has only an idea", { tag: "@phone" }, async ({ page }) => {
  const headers = { Origin: new URL(page.url()).origin };
  const id = crypto.randomUUID();
  const made = [
    await page.request.post("/api/items", { headers, data: { id, title: "December cube", stage: "building" } }),
    await page.request.post(`/api/items/${id}/attempts`, {
      headers,
      data: { id: crypto.randomUUID(), outcome: "success", printedAt: Date.parse("2025-12-30T12:00:00+01:00") },
    }),
    await page.request.post("/api/items", {
      headers,
      data: { id: crypto.randomUUID(), title: "Snow scoop", createdAt: Date.parse("2026-01-01T09:00:00+01:00") },
    }),
  ];
  for (const response of made) expect(response.ok()).toBe(true);

  await page.clock.setFixedTime(new Date("2026-01-01T10:00:00+01:00"));
  // The build itself was captured just now: only its print and the idea are this test's.
  await page.route(/\/api\/journal\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    const entries = body.entries?.filter((entry: { at: number }) => entry.at < Date.parse("2026-01-02T00:00:00+01:00"));
    await route.fulfill({ response, json: { ...body, ...(entries ? { entries } : {}) } });
  });
  await page.goto("/journal");
  const january = page.getByRole("region", { name: "January", exact: true });
  await expect(january.getByText("Snow scoop")).toBeVisible();
  await january.getByRole("link", { name: "See the year" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "2025", exact: true })).toBeVisible();
});

test("the week over New Year has a title of two lines on a phone", { tag: "@phone" }, async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-01-20T10:00:00+01:00"));
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/week/2025-12-29");
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toHaveText(/^Dec\s29,\s2025\s–\sJan\s4,\s2026$/);
    await page.evaluate(() => document.fonts.ready);
    const lines = await title.evaluate(
      (h) => h.getBoundingClientRect().height / parseFloat(getComputedStyle(h).lineHeight),
    );
    expect(Math.round(lines)).toBe(2);
  }
});

test("a week says its dates once when they are its title, also a week still to come", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-01-20T10:00:00+01:00"));
  const header = page.locator("header").filter({ has: page.getByRole("heading", { level: 1 }) });
  for (const [monday, title, dates] of [
    ["2026-02-02", /^Feb\s2\s–\s8,\s2026$/, 0],
    ["2026-01-05", /^Jan\s5\s–\s11,\s2026$/, 0],
    ["2026-01-12", "Last week", 1],
    ["2026-01-19", "This week", 1],
  ] as const) {
    await page.goto(`/week/${monday}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(header.getByText(/^January \d+|^February \d+/)).toHaveCount(dates);
  }
});
