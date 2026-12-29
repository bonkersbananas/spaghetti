import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * An app left open overnight and looked at again in the morning, with nothing new on the server: what says "Today",
 * "This week" or "so far" follows the calendar (lib/use-now.ts, useDay). The dates are past ones, as the server takes
 * no print from its own future.
 */
test.use({ timezoneId: "Europe/Stockholm" });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

const at = (local: string) => new Date(`${local}:00+01:00`);

/** An idea captured, or a build with a print that worked, at a given time. */
async function seed(page: Page, title: string, when: string, printed = true) {
  const headers = { Origin: new URL(page.url()).origin };
  const id = crypto.randomUUID();
  const stage = printed ? "building" : "idea";
  await page.request.post("/api/items", { headers, data: { id, title, stage, createdAt: at(when).getTime() } });
  if (!printed) return;
  const made = await page.request.post(`/api/items/${id}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), outcome: "success", printedAt: at(when).getTime() },
  });
  expect(made.ok()).toBe(true);
}

/** The phone is put away, and taken out again at `local`. */
async function backAt(page: Page, local: string) {
  await page.clock.setFixedTime(at(local));
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
      Object.defineProperty(document, "hidden", { value: state === "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
}

const h = (page: Page, level: 1 | 2 | 3, name: string | RegExp) =>
  page.getByRole("heading", { level, name, exact: true });

test("the Journal, the morning after", { tag: "@phone" }, async ({ page }) => {
  await seed(page, "Night print", "2025-12-31T18:00");
  await page.clock.setFixedTime(at("2025-12-31T20:00"));
  await page.goto("/journal");
  await expect(h(page, 3, /^Today/)).toBeVisible();
  await expect(h(page, 2, "December so far")).toBeVisible();

  await backAt(page, "2026-01-01T08:00");
  await expect(h(page, 3, /^Yesterday/)).toBeVisible();
  await expect(h(page, 2, "December 2025")).toBeVisible();
});

test("the Journal, in view as midnight passes", { tag: "@phone" }, async ({ page }) => {
  await seed(page, "Night print", "2025-12-31T18:00");
  await page.clock.install({ time: at("2025-12-31T23:59") });
  await page.goto("/journal");
  await expect(h(page, 3, /^Today/)).toBeVisible();

  await page.clock.runFor("02:00");
  await expect(h(page, 3, /^Yesterday/)).toBeVisible();
});

test("Ideas, on Monday morning", { tag: "@phone" }, async ({ page }) => {
  await seed(page, "Cable clip", "2025-12-23T12:00", false);
  await page.clock.setFixedTime(at("2025-12-28T20:00"));
  await page.goto("/ideas");
  await expect(page.getByRole("main").getByText("Cable clip").first()).toBeVisible();
  await expect(h(page, 2, /^Last week/)).toHaveCount(0);

  await backAt(page, "2025-12-29T08:00");
  await expect(h(page, 2, /^Last week/)).toBeVisible();
});

test("the week, in view as Sunday ends", { tag: "@phone" }, async ({ page }) => {
  await seed(page, "Night print", "2025-12-23T12:00");
  await page.clock.install({ time: at("2025-12-28T23:59") });
  await page.goto("/week/2025-12-22");
  await expect(h(page, 1, "This week")).toBeVisible();

  await page.clock.runFor("02:00");
  await expect(h(page, 1, "Last week")).toBeVisible();
});

test("the year, in view at New Year", { tag: "@phone" }, async ({ page }) => {
  await seed(page, "Night print", "2025-12-31T18:00");
  await page.clock.install({ time: at("2025-12-31T23:59") });
  await page.goto("/year?year=2025");
  await expect(h(page, 1, "2025 so far")).toBeVisible();

  await page.clock.runFor("02:00");
  await expect(h(page, 1, "2025")).toBeVisible();
});

test("Search, the morning after", { tag: "@phone" }, async ({ page }) => {
  await seed(page, "Night print", "2025-12-31T18:00");
  await page.clock.setFixedTime(at("2025-12-31T20:00"));
  await page.goto("/search?q=night");
  const answers = page.getByRole("main");
  await expect(answers.getByText(/2\sh ago/).first()).toBeVisible();

  await backAt(page, "2026-01-01T08:00");
  await expect(answers.getByText(/Yesterday/).first()).toBeVisible();
});

test("Today on a laptop, the morning after", async ({ page, isMobile }) => {
  test.skip(!!isMobile, "A phone's Today is the Journal");
  await seed(page, "Night print", "2025-12-31T18:00");
  await page.clock.setFixedTime(at("2025-12-31T20:00"));
  await page.goto("/today");
  const main = page.getByRole("main");
  await expect(main.getByText("Wednesday, December 31")).toBeVisible();
  await expect(h(page, 2, "December so far")).toBeVisible();

  await backAt(page, "2026-01-01T08:00");
  await expect(main.getByText("Thursday, January 1")).toBeVisible();
  await expect(main.getByText(/Yesterday, 6:00/).first()).toBeVisible();
  await expect(h(page, 2, "December so far")).toHaveCount(0);
});
