import { expect, type Page, test } from "@playwright/test";
import { watchShifts } from "../scripts/lib/layout-shifts.ts";
import { cacheHolds, clearIdeas, signIn } from "./helpers";

/**
 * Nothing moves under a finger once a screen has drawn: what comes late (a card's code, an answer) finds its place
 * held. The browser's own layout-shift entries say so; pnpm design:shift measures every screen this way.
 */

const origin = (page: Page) => new URL(page.url()).origin;

/** What moved, as the browser saw it, with the words of the thing that moved. */
const moved = (page: Page) =>
  page.evaluate(() =>
    window.__shifts
      .filter(({ value }) => value > 0.002)
      .map(({ value, moved }) => `${value.toFixed(3)}: ${moved[0]?.by} ${moved[0]?.what}`),
  );

/** Holds what matches until the test lets it go. */
async function hold(page: Page, what: RegExp) {
  let release = () => {};
  const released = new Promise<void>((done) => (release = done));
  let asked = () => {};
  const wasAsked = new Promise<void>((done) => (asked = done));
  await page.route(what, async (route) => {
    asked();
    await released;
    await route.continue().catch(() => undefined);
  });
  return { release, wasAsked };
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

test("the prints on the bed come into a place as tall as they are, so In progress never drops", {
  tag: "@phone",
}, async ({ page }) => {
  const headers = { Origin: origin(page) };
  const [printing, between] = [crypto.randomUUID(), crypto.randomUUID()];
  for (const [id, title] of [
    [printing, "Orecchiette tray"],
    [between, "Ravioli stamp"],
  ])
    await page.request.post("/api/items", { headers, data: { id, title, note: "", stage: "building" } });
  await page.request.post(`/api/items/${printing}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), settings: { estimatedMinutes: 90 } },
  });
  await page.goto("/builds");
  const bed = page.getByRole("button", { name: "How did it go?" });
  await expect(bed).toBeVisible();
  await expect.poll(() => cacheHolds(page, "Orecchiette tray")).toBe(true);
  await page.goto("about:blank");

  // The next visit draws from the saved copy, and the cards' code comes a moment later.
  const cards = await hold(page, /BuildsBed/);
  await page.addInitScript(watchShifts);
  await page.goto("/builds", { waitUntil: "commit" });
  await expect(page.getByRole("heading", { name: /^In progress/ })).toBeVisible();
  await cards.wasAsked;
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    window.__shifts = [];
  });
  cards.release();
  await expect(bed).toBeVisible();
  await page.waitForTimeout(300);
  expect(await moved(page)).toEqual([]);
});

test("the Pantry's shelf waits for what is in the printer rather than being pushed down by it", {
  tag: "@phone",
}, async ({ page }) => {
  const headers = { Origin: origin(page) };
  const id = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers,
    data: { id, material: "PLA", brand: "Durum", colorName: "Semolina", colorHex: "#d9a441" },
  });
  try {
    const printer = await hold(page, /\/api\/printer$/);
    await page.goto("/pantry", { waitUntil: "commit" });
    await expect(page.getByRole("heading", { level: 1, name: "Pantry" })).toBeVisible();
    await printer.wasAsked;
    await page.waitForTimeout(500);
    // Never a claim about the AMS that its answer takes back.
    await expect(page.getByText("of 4 loaded")).toHaveCount(0);
    printer.release();
    await expect(page.getByText("of 4 loaded").first()).toBeVisible();
    await expect(page.getByText("Semolina").first()).toBeVisible();
  } finally {
    await page.request.delete(`/api/spools/${id}`, { headers });
  }
});
