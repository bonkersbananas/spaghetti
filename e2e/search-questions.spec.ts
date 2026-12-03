import { expect, type Page, test } from "@playwright/test";
import { recently } from "./clock.ts";
import { clearIdeas, signIn } from "./helpers";

/**
 * "Find what worked last time in one search": the questions people ask, answered with what worked first and the
 * words that matched in view, then one tap to start again. At desktop width; the @phone tests in journal-search.spec.ts
 * search on a phone.
 */

const origin = (page: Page) => new URL(page.url()).origin;
const MINUTE = 60_000;

async function post(page: Page, url: string, data: object) {
  const response = await page.request.post(url, { headers: { Origin: origin(page) }, data });
  expect(response.ok(), `${url}: ${response.status()} ${await response.text()}`).toBe(true);
  return response;
}

const petg = (bed: number) => ({
  filaments: [{ type: "PETG", brand: "Bambu", colorName: "Blue", colorHex: "#2f6f9f" }],
  bedType: "Textured PEI Plate",
  bedTemperature: bed,
  nozzleDiameter: 0.4,
});

async function seed(page: Page) {
  const build = crypto.randomUUID();
  await post(page, "/api/items", { id: build, title: "Tugboat hull", stage: "building" });
  await post(page, `/api/items/${build}/attempts`, {
    id: crypto.randomUUID(),
    outcome: "failed",
    failureTags: ["warping"],
    note: "Corners lifted",
    settings: petg(70),
    // Minutes ago, not hours: "today" is the workspace's (Stockholm) day, and a few hours back is yesterday after midnight.
    printedAt: recently(2 * MINUTE),
  });
  const worked = crypto.randomUUID();
  await post(page, `/api/items/${build}/attempts`, {
    id: worked,
    outcome: "success",
    note: "Clean and flat",
    settings: petg(80),
    printedAt: recently(MINUTE),
  });
  return { build, worked };
}

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("a settings question leads with what worked, shows the matching setting and starts again in one tap", async ({
  page,
}) => {
  const { build, worked } = await seed(page);
  await page.goto("/search");
  const box = page.getByRole("searchbox", { name: "Search" });
  await box.pressSequentially("PETG bed temp");

  const answer = page.getByRole("region", { name: "What worked" });
  await expect(answer.getByRole("link")).toHaveCount(1);
  const result = answer.getByRole("link", { name: /attempt 2.*Tugboat hull|Tugboat hull · attempt 2/ });
  await expect(result).toContainText("Clean and flat");
  // The setting the words matched is on the card.
  await expect(result.locator("mark", { hasText: "bed" })).toBeVisible();
  await expect(result).toContainText("80 °C");
  // What went wrong comes after, under its own heading.
  await expect(page.getByRole("region", { name: "Attempts" }).getByRole("link")).toHaveCount(1);

  await answer.getByRole("button", { name: /Start again/ }).click();
  await expect(page).toHaveURL(new RegExp(`/builds/${build}\\?attempt=`));
  await expect(page.getByText("Started again")).toBeVisible();
  // The new attempt is printing, on the settings that worked.
  await expect
    .poll(async () => {
      const { item } = await (await page.request.get(`/api/items/${build}`)).json();
      const latest = item.attempts.at(-1);
      return item.attempts.length === 3 && latest.id !== worked && latest.outcome === null
        ? latest.settings.bedTemperature
        : null;
    })
    .toBe(80);
});

test("a material leads with the prints that worked; its recipe and twist follow as quiet rows", async ({ page }) => {
  const { worked } = await seed(page);
  const recipe = crypto.randomUUID();
  const twist = crypto.randomUUID();
  await post(page, "/api/recipes", { id: recipe, name: "Flat PETG", note: "", sourceAttemptId: worked });
  await post(page, "/api/twists", { id: twist, name: "PETG tugboat hook" });
  try {
    await page.goto("/search?q=PETG");
    const answer = page.getByRole("region", { name: "What worked" });
    await expect(answer.getByRole("link")).toHaveCount(1);
    await expect(page.getByRole("region", { name: "Recipes" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Twists" })).toBeVisible();
    const order = await page.getByRole("region").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    const at = (name: string) => order.indexOf(name);
    expect(at("What worked")).toBeGreaterThanOrEqual(0);
    expect(at("What worked")).toBeLessThan(at("Recipes"));
    expect(at("Recipes")).toBeLessThan(at("Twists"));
    // The recipe is a compact row, not a full card: no "Recipe" chip.
    await expect(page.getByRole("region", { name: "Recipes" }).getByText("Recipe", { exact: true })).toHaveCount(0);
  } finally {
    await page.request.delete(`/api/recipes/${recipe}`, { headers: { Origin: origin(page) } });
    await page.request.delete(`/api/twists/${twist}`, { headers: { Origin: origin(page) } });
  }
});

test("one word of a long title finds that build before its prints", async ({ page }) => {
  const build = crypto.randomUUID();
  await post(page, "/api/items", {
    id: build,
    title: "Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D",
    stage: "building",
  });
  await post(page, `/api/items/${build}/attempts`, {
    id: crypto.randomUUID(),
    outcome: "success",
    note: "The scraper came out clean",
    printedAt: recently(MINUTE),
  });
  await page.goto("/search?q=scraper");
  await expect(page.getByRole("region", { name: "What worked" })).toBeVisible();
  const order = await page.getByRole("region").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  expect(order.indexOf("Builds")).toBeGreaterThanOrEqual(0);
  expect(order.indexOf("Builds")).toBeLessThan(order.indexOf("What worked"));
});

test("a question in words, a typo and a time are understood", async ({ page }) => {
  await seed(page);
  await page.goto("/search?q=what%20worked%20for%20the%20tugboat");
  await expect(page.getByRole("region", { name: "What worked" }).getByRole("link")).toHaveCount(1);

  await page.goto("/search?q=wraping");
  await expect(page.getByText("Showing results for")).toBeVisible();
  await expect(page.getByText("warping", { exact: true }).first()).toBeVisible();

  await page.goto("/search?q=warping%20today");
  await expect(page.getByText("today", { exact: true })).toBeVisible();
  // It warped, then the next one worked: that answers it, and the warped one follows.
  await expect(page.getByRole("region", { name: "What fixed it" }).getByRole("link")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Times it happened" }).getByRole("link")).toHaveCount(1);
});

test("a spool is found by its colour", async ({ page }) => {
  const id = crypto.randomUUID();
  await post(page, "/api/spools", { id, material: "PLA", brand: "Polymaker", colorName: "Terracotta", finish: "silk" });
  try {
    await page.goto("/search?q=silk%20terracotta");
    const spools = page.getByRole("region", { name: "Spools" });
    await expect(spools.getByRole("link", { name: /Terracotta/ })).toBeVisible();
    await spools.getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/pantry/${id}`));
  } finally {
    await page.request.delete(`/api/spools/${id}`, { headers: { Origin: origin(page) } });
  }
});

test.describe("on a laptop", () => {
  test.skip(({ isMobile }) => isMobile, "phones have no palette");

  test("the palette puts what worked first and shows the setting that matched", async ({ page }) => {
    await seed(page);
    await page.goto("/ideas");
    await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
    await page.getByRole("button", { name: /Jump to/ }).click();
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("combobox", { name: "Jump to or run" }).pressSequentially("petg bed temp");
    const worked = dialog.getByRole("group", { name: "What worked" });
    await expect(worked.getByRole("option", { name: /Tugboat hull.*Attempt 2/ })).toContainText("bed 80 °C");
  });

  test("a question with a word nothing has still shows the closest, and says so; opening a row goes at once", async ({
    page,
  }) => {
    const { build } = await seed(page);
    await page.goto("/ideas");
    await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
    await page.getByRole("button", { name: /Jump to/ }).click();
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(dialog).toBeVisible();
    await dialog
      .getByRole("combobox", { name: "Jump to or run" })
      .pressSequentially("what settings did the last PETG part use?");
    await expect(dialog.getByText("Closest first.")).toBeVisible();
    await expect(dialog.getByRole("option", { name: /Tugboat hull/ }).first()).toBeVisible();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(new RegExp(`/builds/${build}`));
  });

  test("what went wrong leads in the palette as its own group, with a print still going under Attempts", async ({
    page,
  }) => {
    const latch = crypto.randomUUID();
    await post(page, "/api/items", { id: latch, title: "Gate latch", stage: "building" });
    await post(page, `/api/items/${latch}/attempts`, {
      id: crypto.randomUUID(),
      outcome: "failed",
      note: "latch snapped",
      settings: petg(70),
      printedAt: recently(2 * MINUTE),
    });
    await post(page, `/api/items/${latch}/attempts`, {
      id: crypto.randomUUID(),
      note: "latch again",
      settings: petg(70),
      printedAt: recently(MINUTE),
    });
    await page.goto("/ideas");
    await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
    await page.getByRole("button", { name: /Jump to/ }).click();
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await dialog.getByRole("combobox", { name: "Jump to or run" }).pressSequentially("what went wrong with the latch");
    const wrong = dialog.getByRole("group", { name: "What went wrong" });
    await expect(wrong.getByRole("option")).toHaveCount(1);
    await expect(wrong.getByRole("option")).toContainText("Attempt 1");
    await expect(dialog.getByRole("group", { name: "Attempts" }).getByRole("option")).toContainText("Attempt 2");
    await expect(dialog.getByText("Nothing has gone wrong")).toHaveCount(0);
  });

  test("a question about what went wrong says so when nothing did, in the palette too", async ({ page }) => {
    const hinge = crypto.randomUUID();
    await post(page, "/api/items", { id: hinge, title: "Gate hinge", stage: "building" });
    await post(page, `/api/items/${hinge}/attempts`, {
      id: crypto.randomUUID(),
      outcome: "success",
      note: "Clean",
      settings: petg(70),
      printedAt: recently(MINUTE),
    });
    await page.goto("/search");
    await page.getByRole("searchbox", { name: "Search" }).pressSequentially("what went wrong with the hinge");
    await expect(page.getByText("Nothing has gone wrong with this yet.")).toBeVisible();
    await expect(page.getByRole("link", { name: /Gate hinge/ }).first()).toBeVisible();
    await page.getByRole("button", { name: /Jump to/ }).click();
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await dialog.getByRole("combobox", { name: "Jump to or run" }).pressSequentially("what went wrong with the hinge");
    await expect(dialog.getByText("Nothing has gone wrong with this yet.")).toBeVisible();
  });
});

test("a mark inside one word sits flush, and a long address in a note is shortened", async ({ page }) => {
  const build = crypto.randomUUID();
  await post(page, "/api/items", {
    id: build,
    title: "cable-comb-v2",
    note: "Hull in halves: https://www.printables.com/model/512340-bath-tugboat",
    stage: "building",
  });
  await page.goto("/search");
  await page.getByRole("searchbox", { name: "Search" }).pressSequentially("cable comb");
  const marks = page.locator("main mark");
  await expect(marks).toHaveCount(2);
  const [first, second] = await Promise.all([marks.nth(0).boundingBox(), marks.nth(1).boundingBox()]);
  // "cable" and "comb" are 1 hyphen apart: no padding opens a gap beside it.
  expect(second!.x - (first!.x + first!.width)).toBeLessThan(10);
  await page.getByRole("searchbox", { name: "Search" }).fill("tugboat");
  await expect(page.getByText("printables.com · Bath tugboat")).toBeVisible();
  await expect(page.getByText("https://www.printables.com")).toHaveCount(0);
});

test("'what went wrong with the hook' finds the hook's failures even when an idea is for 'the kitchen'", async ({
  page,
}) => {
  const hook = crypto.randomUUID();
  await post(page, "/api/items", { id: hook, title: "Towel hook", stage: "building" });
  await post(page, `/api/items/${hook}/attempts`, {
    id: crypto.randomUUID(),
    outcome: "failed",
    failureTags: ["warping"],
    note: "Snapped at the base",
    settings: petg(70),
    printedAt: recently(MINUTE),
  });
  const idea = crypto.randomUUID();
  await post(page, "/api/items", { id: idea, title: "Spice rack" });
  const patched = await page.request.patch(`/api/items/${idea}`, {
    headers: { Origin: origin(page) },
    data: { forWhom: "the kitchen" },
  });
  expect(patched.ok()).toBe(true);
  await page.goto("/search");
  await page.getByRole("searchbox", { name: "Search" }).pressSequentially("what went wrong with the hook");
  await expect(page.getByRole("link", { name: /Towel hook/ }).first()).toBeVisible();
  await expect(page.getByText("Not a single strand")).toHaveCount(0);
});
