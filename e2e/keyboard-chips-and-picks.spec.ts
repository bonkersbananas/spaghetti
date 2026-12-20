import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, rovingReady, signIn } from "./helpers.ts";

/**
 * Arrow keys the standard way: a group of chips is one Tab stop and the arrows walk it; a pick list's arrows step
 * through its rows. Desktop only: the keyboard is the laptop's.
 */
test.skip(({ viewport }) => (viewport?.width ?? 0) < 768, "The keyboard is the desktop's");

const origin = (page: Page) => new URL(page.url()).origin;
const tokens: string[] = [];
let hadBridge = false;

test.beforeEach(async ({ page }) => {
  await signIn(page);
  hadBridge = !!(await (await page.request.get("/api/printer")).json()).bridge;
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
  if (tokens.length && !hadBridge)
    await page.request.delete("/api/printer/bridge", { headers: { Origin: origin(page) } });
  const { agents } = await (await page.request.get("/api/agents")).json();
  for (const agent of agents)
    for (const token of agent.tokens)
      await page.request.delete(`/api/agents/${agent.id}/tokens/${token.id}`, { headers: { Origin: origin(page) } });
  tokens.splice(0);
  // The slot test's spools (and the New spool sheet's draft): other specs expect an empty pantry.
  const headers = { Origin: origin(page) };
  const { spools } = await (await page.request.get("/api/spools")).json();
  for (const spool of spools) await page.request.delete(`/api/spools/${spool.id}`, { headers });
});

async function build(page: Page, title: string) {
  const id = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title, stage: "building" },
  });
  expect(made.ok()).toBe(true);
  return id;
}

async function attempt(page: Page, itemId: string, data: Record<string, unknown> = {}) {
  const id = crypto.randomUUID();
  const made = await page.request.post(`/api/items/${itemId}/attempts`, {
    headers: { Origin: origin(page) },
    data: { id, settings: { estimatedMinutes: 90 }, ...data },
  });
  expect(made.ok()).toBe(true);
  return id;
}

async function photo(page: Page, itemId: string, file: string) {
  const buffer = readFileSync(`e2e/fixtures/${file}`);
  const put = await page.request.put(`/api/items/${itemId}/photos/${crypto.randomUUID()}`, {
    headers: { Origin: origin(page) },
    multipart: {
      width: "1200",
      height: "900",
      color: "#6b5a4a",
      large: { name: "large.jpg", mimeType: "image/jpeg", buffer },
      thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer },
    },
  });
  expect(put.ok()).toBe(true);
}

/** What the bridge does when a print starts that nothing matches: a build of its own, then the attempt. */
async function bridgeFiles(page: Page, name: string) {
  if (!tokens[0]) {
    const made = await page.request.post("/api/agents", {
      headers: { Origin: origin(page) },
      data: { name: "Printer bridge", scopes: ["read", "attempts", "printer"] },
    });
    tokens.push((await made.json()).token);
    const told = await page.request.put("/api/printer/bridge", {
      headers: { Origin: origin(page), Authorization: `Bearer ${tokens[0]}` },
      data: {},
    });
    expect(told.ok()).toBe(true);
  }
  const headers = { Origin: origin(page), Authorization: `Bearer ${tokens[0]}` };
  const ownId = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  expect(
    (await page.request.post("/api/items", { headers, data: { id: ownId, title: name, stage: "building" } })).ok(),
  ).toBe(true);
  const filed = await page.request.post(`/api/items/${ownId}/attempts`, {
    headers,
    data: {
      id: attemptId,
      printedAt: Date.now() - 5 * 60_000,
      print: { name, gcodeFile: "Metadata/plate_1.gcode", plate: 1, estimateMinutes: 40 },
    },
  });
  expect(filed.ok()).toBe(true);
  return { ownId, attemptId };
}

test("a chip group is one Tab stop and the arrows walk it without picking", async ({ page }) => {
  await page.goto("/pantry");
  await expect(page.getByRole("heading", { level: 1, name: "Pantry" })).toBeVisible();
  await page.keyboard.press("n");
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await expect(sheet).toBeVisible();
  const material = sheet.getByRole("group", { name: "Material" });
  const pla = material.getByRole("button", { name: "PLA", exact: true });
  const plus = material.getByRole("button", { name: "PLA+", exact: true });
  // The arrow keys attach after the sheet mounts (lib/roving.ts): the group says when they have.
  await rovingReady(pla);
  await pla.focus();
  await page.keyboard.press("ArrowRight");
  await expect(plus).toBeFocused();
  // Moving doesn't pick: Space or Enter does.
  await expect(plus).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Space");
  await expect(plus).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(pla).toBeFocused();
  await expect(plus).toHaveAttribute("aria-pressed", "true");
  // One stop: Tab leaves the group instead of visiting its other thirteen chips.
  // "Other" opens a field of its own: arrowing past it must not pick it and pull the focus out of the chips.
  await material.getByRole("button", { name: "PVA", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(material.getByRole("button", { name: "Other" })).toBeFocused();
  await expect(sheet.getByRole("textbox", { name: "Other material" })).toHaveCount(0);
  // Typed text survives walking back through the chips.
  await page.keyboard.press("Enter");
  const other = sheet.getByRole("textbox", { name: "Other material" });
  await expect(other).toBeFocused();
  await page.keyboard.type("PPA-CF");
  await material.getByRole("button", { name: "Other" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(other).toHaveValue("PPA-CF");
  await pla.focus();
  await page.keyboard.press("Tab");
  const inGroup = await page.evaluate(() => !!document.activeElement?.closest("[role=group][aria-label=Material]"));
  expect(inGroup).toBe(false);
  // Every chip is still in the page for a screen reader's swipe: only the Tab key skips them.
  expect(await material.getByRole("button").count()).toBeGreaterThan(10);
  // The colour swatches are one stop too, and the arrows pick one colour.
  const common = sheet.getByRole("radiogroup", { name: "Common colors" });
  const swatches = common.getByRole("radio");
  await rovingReady(swatches.first());
  await swatches.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(swatches.nth(1)).toBeFocused();
  await expect(swatches.nth(1)).toHaveAttribute("aria-checked", "false");
  await page.keyboard.press("Space");
  await expect(swatches.nth(1)).toHaveAttribute("aria-checked", "true");
  // The sheet is a short walk to "Add to pantry" now (about 45 Tabs before).
  await pla.focus();
  let tabs = 0;
  const add = sheet.getByRole("button", { name: "Add to pantry" });
  while (!(await add.evaluate((el) => el === document.activeElement)) && tabs < 60) {
    await page.keyboard.press("Tab");
    tabs++;
  }
  expect(tabs).toBeLessThan(14);
});

test("filter chips: one Tab stop, arrows move the focus without toggling", async ({ page }) => {
  const id = await build(page, "Chips");
  await attempt(page, id, { outcome: "failed", printedAt: Date.now() - 3_600_000 });
  await page.goto("/journal");
  const chip = page.getByRole("button", { name: "Only failures" });
  await expect(chip).toBeVisible();
  const group = page.getByRole("group").filter({ has: chip }).first();
  await rovingReady(chip);
  const count = await group.locator("[data-roving]").count();
  expect(count).toBeGreaterThan(1);
  const stops = await group
    .locator("[data-roving]")
    .evaluateAll((els) => els.filter((el) => (el as HTMLElement).tabIndex === 0).length);
  expect(stops).toBe(1);
  await group.locator("[data-roving]").first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(group.locator("[data-roving]").nth(1)).toBeFocused();
  // Moving doesn't toggle anything: nothing in the group is pressed.
  expect(await group.locator("[data-roving][aria-pressed=true]").count()).toBe(0);
});

test("Which build?: ArrowDown from the search field walks the rows, ArrowUp goes back, Enter picks", async ({
  page,
}) => {
  await build(page, "Arrow target one");
  await build(page, "Arrow target two");
  await bridgeFiles(page, "zzq-arrow-print");
  await page.goto("/today");
  const card = page.locator("article").filter({ hasText: "zzq-arrow-print" });
  const which = card.getByRole("button", { name: /Which build\?|Another build/ });
  await expect(which).toBeVisible();
  await which.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Which build is this?" });
  const field = sheet.getByRole("searchbox", { name: "Search builds" });
  await expect(field).toBeFocused();
  const rows = sheet.locator("[data-pick]");
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(0)).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(field).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("a slot's spool list: arrows step through the spools", async ({ page }) => {
  const headers = { Origin: new URL(page.url()).origin };
  for (const [material, colorName, colorHex] of [
    ["PLA", "Teal arrow", "#2c8a87"],
    ["PETG", "Rose arrow", "#d98a9a"],
    ["PLA", "Sand arrow", "#d8c39a"],
  ])
    await page.request.post("/api/spools", {
      headers,
      data: { id: crypto.randomUUID(), material, colorName, colorHex },
    });
  await page.goto("/pantry");
  const unit = page.getByRole("region", { name: "AMS A" });
  await expect(unit.locator("[data-slot]")).toHaveCount(4);
  await unit.locator("[data-slot]").first().focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  const rows = sheet.locator("[data-pick]");
  await expect(rows.nth(2)).toBeVisible();
  await rows.first().focus();
  await page.keyboard.press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(rows.first()).toBeFocused();
});

const headers = (page: Page) => ({ Origin: origin(page) });

async function trackedSpool(page: Page, data: Record<string, unknown> = {}) {
  const id = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers: headers(page),
    data: { id, material: "PLA", colorName: "Walk", ...data },
  });
  await page.request.put(`/api/spools/${id}/weight`, { headers: headers(page), data: { netGrams: 1000 } });
  return id;
}
const spoolOf = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/spools/${id}`)).json()).spool as {
    netGrams: number | null;
    gramsLeft: number | null;
    colorHex: string | null;
  };

test("Set the weight: the arrows look around and save nothing; Space picks", async ({ page }) => {
  const id = await trackedSpool(page);
  await page.request.post(`/api/spools/${id}/weighings`, {
    headers: headers(page),
    data: { id: crypto.randomUUID(), gramsLeft: 640 },
  });
  const puts: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PUT" && request.url().includes(`/api/spools/${id}/weight`)) puts.push(request.url());
  });
  await page.goto(`/pantry/${id}`);
  await page.getByRole("button", { name: "Set the weight" }).click();
  const sheet = page.getByRole("dialog", { name: "Set the weight" });
  await expect(sheet).toBeVisible();
  // The sheet's first focus is on its first chip: walking from there, to both ends and past Other, saves nothing.
  await rovingReady(sheet.locator("[data-roving]").first());
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("End");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Home");
  await page.waitForTimeout(800);
  expect(puts).toEqual([]);
  expect((await spoolOf(page, id)).netGrams).toBe(1000);
  expect((await spoolOf(page, id)).gramsLeft).toBe(640);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await spoolOf(page, id)).netGrams).toBe(500);
});

test("the spool page's colours: arrowing through the swatches keeps a custom colour", async ({ page }) => {
  const id = await trackedSpool(page, { colorHex: "#123456", colorName: "Label teal" });
  await page.goto(`/pantry/${id}`);
  const common = page.getByRole("radiogroup", { name: "Common colors" });
  await expect(common).toBeVisible();
  const swatches = common.getByRole("radio");
  await rovingReady(swatches.first());
  await swatches.first().focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("End");
  // The page autosaves a moment after a change.
  await page.waitForTimeout(1500);
  expect((await spoolOf(page, id)).colorHex).toBe("#123456");
  await page.keyboard.press("Space");
  await expect.poll(async () => (await spoolOf(page, id)).colorHex).not.toBe("#123456");
});

test("Not tracked can be undone: the weight and every weighing come back", async ({ page }) => {
  const id = await trackedSpool(page);
  for (const gramsLeft of [800, 640])
    await page.request.post(`/api/spools/${id}/weighings`, {
      headers: headers(page),
      data: { id: crypto.randomUUID(), gramsLeft },
    });
  await page.goto(`/pantry/${id}`);
  await page.getByRole("button", { name: "Set the weight" }).click();
  const sheet = page.getByRole("dialog", { name: "Set the weight" });
  await sheet.getByRole("button", { name: "Not tracked" }).click();
  await expect.poll(async () => (await spoolOf(page, id)).gramsLeft).toBeNull();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await spoolOf(page, id)).netGrams).toBe(1000);
  await expect.poll(async () => (await spoolOf(page, id)).gramsLeft).toBe(640);
  // The undo sends the weighings back one at a time, newest first: the grams read 640 as soon as the first has
  // landed, while the 800 g one may still be on its way.
  await expect
    .poll(async () => {
      const usage = await (await page.request.get(`/api/spools/${id}/usage`)).json();
      return usage.weighings.map((w: { gramsLeft: number }) => w.gramsLeft).sort();
    })
    .toEqual([640, 800]);
});

test("Not tracked changes nothing when the weighings can't be read first", async ({ page }) => {
  const id = await trackedSpool(page);
  await page.request.post(`/api/spools/${id}/weighings`, {
    headers: headers(page),
    data: { id: crypto.randomUUID(), gramsLeft: 700 },
  });
  await page.goto(`/pantry/${id}`);
  await page.getByRole("button", { name: "Set the weight" }).click();
  await page.route(`**/api/spools/${id}/usage`, (route) => route.abort());
  await page.getByRole("dialog", { name: "Set the weight" }).getByRole("button", { name: "Not tracked" }).click();
  await expect(page.getByText("Couldn't stop counting grams")).toBeVisible();
  const spool = await spoolOf(page, id);
  expect(spool.netGrams).toBe(1000);
  expect(spool.gramsLeft).toBe(700);
});

test("Add to a build: ArrowDown from the search field walks the builds, ArrowUp goes back", async ({ page }) => {
  await build(page, "Arrow home one");
  await build(page, "Arrow home two");
  const idea = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id: idea, title: "Arrow idea" } });
  await page.goto(`/ideas/${idea}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Arrow idea");
  await page.keyboard.press("a");
  const sheet = page.getByRole("dialog");
  const field = sheet.getByRole("textbox", { name: "Search builds" });
  await expect(field).toBeFocused();
  const rows = sheet.locator("[data-pick]");
  // The builds come from the server: an arrow pressed before they are drawn has no row to walk to.
  await expect(rows).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  await expect(rows.first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(field).toBeFocused();
});

test("Start a build: the link row leaves the arrows to the grid", async ({ page }) => {
  // With ideas to pick from the sheet is a search and a grid.
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id: crypto.randomUUID(), title: "Grid idea" },
  });
  await page.goto("/builds");
  await expect(page.getByRole("heading", { level: 1, name: "Builds" })).toBeVisible();
  await page.keyboard.press("n");
  const sheet = page.getByRole("dialog");
  // Until the ideas have loaded the sheet shows the link field (no ideas yet): wait for the search, or the first
  // letters go into the link field and the rest into the search when the ideas arrive.
  const field = sheet.getByRole("textbox", { name: "Search ideas" });
  await expect(field).toBeFocused();
  await page.keyboard.type("https://www.printables.com/model/4-carrying-handle");
  const row = sheet.getByRole("button", { name: /Start a build with this link/ });
  await expect(row).toBeVisible();
  // The grid walks its tiles with the arrows; the row mustn't take them for a list of its own.
  await expect(row).not.toHaveAttribute("data-pick");
});
