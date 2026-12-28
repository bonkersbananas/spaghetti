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

/** A spool on the shelf (an empty pantry draws no AMS); answers with what deletes it. */
async function aSpool(page: Page) {
  const headers = { Origin: origin(page) };
  const id = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers,
    data: { id, material: "PLA", brand: "Durum", colorName: "Semolina", colorHex: "#d9a441" },
  });
  return () => page.request.delete(`/api/spools/${id}`, { headers });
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
  const takeAway = await aSpool(page);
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
    await takeAway();
  }
});

test("a height kept at another width holds no place: the Pantry's bays aren't the Printer page's", async ({ page }) => {
  // What the other page drew, far taller, at its own width.
  await page.addInitScript(() => {
    for (const count of [0, 1, 2, 3, 4]) localStorage.setItem(`sg-height-ams-A-${count}`, "[[300,900]]");
  });
  const takeAway = await aSpool(page);
  try {
    await page.goto("/pantry");
    const unit = page.getByRole("region", { name: "AMS A" });
    await expect(unit).toBeVisible();
    expect((await unit.boundingBox())?.height).toBeLessThan(500);
  } finally {
    await takeAway();
  }
});

test("the Pantry's shelf stays when the printer's answer fails, also as it is asked again", async ({ page }) => {
  const takeAway = await aSpool(page);
  try {
    await page.goto("about:blank");
    let again = () => {};
    const asked = new Promise<void>((done) => (again = done));
    let holding = false;
    await page.route(/\/api\/printer$/, async (route) => {
      if (!holding) return route.fulfill({ status: 500, json: { error: "No" } });
      again();
    });
    await page.goto("/pantry");
    const spool = page.locator("main").getByText("Semolina").first();
    await expect(spool).toBeVisible({ timeout: 15_000 });
    holding = true;
    await page.evaluate(() => {
      // Coming back to the tab asks again.
      document.dispatchEvent(new Event("visibilitychange"));
      window.dispatchEvent(new Event("focus"));
    });
    await asked;
    await expect(spool).toBeVisible();
  } finally {
    await takeAway();
  }
});

test("the Printer page holds what waits for the spools, and never says the bays are empty meanwhile", {
  tag: "@phone",
}, async ({ page }) => {
  // Something was low last time.
  await page.addInitScript(() => localStorage.setItem("sg-height-printer-low", "[[350,200]]"));
  const spools = await hold(page, /\/api\/spools$/);
  await page.goto("/printer", { waitUntil: "commit" });
  await expect(page.getByRole("heading", { name: "Upkeep" })).toBeVisible();
  await spools.wasAsked;
  // Its own heading from the start, and its list, while what is low still waits above it.
  await expect(page.getByRole("button", { name: "Add a task" })).toBeVisible();
  await expect(page.getByText("of 4 loaded")).toHaveCount(0);
  await expect(page.locator('[data-place="printer-low"]')).toBeVisible();
  spools.release();
  await expect(page.getByText("of 4 loaded").first()).toBeVisible();
});

test("a build asks for its recipes with itself, and holds their place when they come later", {
  tag: "@phone",
}, async ({ page }) => {
  const headers = { Origin: origin(page) };
  const [build, attempt, recipe] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  await page.request.post("/api/items", {
    headers,
    data: { id: build, title: "Gnocchi board", note: "", stage: "building" },
  });
  await page.request.post(`/api/items/${build}/attempts`, {
    headers,
    data: { id: attempt, outcome: "success", settings: { filaments: [{ type: "PLA" }], layerHeight: 0.2 } },
  });
  await page.request.post("/api/recipes", {
    headers,
    data: { id: recipe, name: "Slow PLA", note: "", sourceAttemptId: attempt },
  });
  try {
    await page.goto(`/builds/${build}`);
    const worked = page.getByRole("region", { name: "What worked" });
    await expect(worked.getByText("Slow PLA")).toBeVisible();
    await page.goto("about:blank");

    // As after an update: the saved answers are gone, the heights are not.
    await page.addInitScript(() => indexedDB.deleteDatabase("spaghetti-cache"));
    await page.addInitScript(watchShifts);
    const item = await hold(page, new RegExp(`/api/items/${build}$`));
    const recipes = await hold(page, /\/api\/recipes$/);
    await page.goto(`/builds/${build}`, { waitUntil: "commit" });
    await item.wasAsked;
    await recipes.wasAsked;
    item.release();
    await expect(worked).toBeVisible();
    // Not offered, then taken back: it is a recipe already.
    await expect(worked.getByRole("button", { name: "Save as recipe" })).toHaveCount(0);
    await page.waitForTimeout(300);
    await page.evaluate(() => {
      window.__shifts = [];
    });
    recipes.release();
    await expect(worked.getByText("Slow PLA")).toBeVisible();
    await expect(worked.getByText("Saved as a recipe")).toBeVisible();
    await page.waitForTimeout(300);
    expect(await moved(page)).toEqual([]);
  } finally {
    await page.request.delete(`/api/recipes/${recipe}`, { headers });
  }
});
