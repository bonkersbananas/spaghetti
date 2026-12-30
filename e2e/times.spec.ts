import { expect, type Page, test } from "@playwright/test";
import { middayZone } from "./clock.ts";
import { clearIdeas, signIn } from "./helpers";

/**
 * Times that count ("12 min ago") on a page left open: they follow the clock with nothing new on the server
 * (lib/use-now.ts, useTimeText).
 */
const HOUR = 3_600_000;
// "2 h ago" is only said inside the browser's own day.
test.use({ timezoneId: middayZone() });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

/** The page open, with what arrives late already in: a late draw would set the times right by the way. */
async function open(page: Page, url: string) {
  await page.goto(url, { waitUntil: "networkidle" });
  await page.waitForTimeout(1000);
}

async function seed(page: Page, data: Record<string, unknown>) {
  const id = crypto.randomUUID();
  const headers = { Origin: new URL(page.url()).origin };
  const made = await page.request.post("/api/items", { headers, data: { id, ...data } });
  expect(made.ok()).toBe(true);
  return { id, headers };
}

/** The phone is put away, and taken out again at `now`. */
async function backAt(page: Page, now: number) {
  await page.clock.setFixedTime(now);
  await page.evaluate(() => {
    for (const state of ["hidden", "visible"]) {
      Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
      Object.defineProperty(document, "hidden", { value: state === "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    }
  });
}

test("a build's page, two hours later", { tag: "@phone" }, async ({ page }) => {
  const { id, headers } = await seed(page, { title: "Left open", stage: "building" });
  const made = await page.request.post(`/api/items/${id}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), outcome: "success", printedAt: Date.now() },
  });
  expect(made.ok()).toBe(true);
  // Read after the seed, so two hours later is never a few milliseconds short of two.
  const now = Date.now();
  await page.clock.setFixedTime(now);
  await open(page, `/builds/${id}`);
  const main = page.getByRole("main");
  await expect(main.getByText("started just now").filter({ visible: true }).first()).toBeVisible();
  await expect(main.getByText("Just now").filter({ visible: true }).first()).toBeVisible();

  await backAt(page, now + 2 * HOUR);
  await expect(main.getByText("started 2 h ago").filter({ visible: true }).first()).toBeVisible();
  await expect(main.getByText("2 h ago", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(main.getByText("Just now")).toHaveCount(0);
});

test("the Ideas list, two hours later", { tag: "@phone" }, async ({ page }) => {
  await seed(page, { title: "Cable clip" });
  const now = Date.now();
  await page.clock.setFixedTime(now);
  await open(page, "/ideas");
  const card = page.getByRole("list", { name: "Ideas" }).getByRole("listitem");
  await expect(card).toContainText("Just now");

  await backAt(page, now + 2 * HOUR);
  await expect(card).toContainText(/2\sh ago/);
});
