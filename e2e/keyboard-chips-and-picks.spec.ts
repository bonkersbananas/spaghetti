import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers.ts";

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

test("a chip group is one Tab stop and the arrows walk it; in a one-choice group they pick", async ({ page }) => {
  await page.goto("/pantry");
  await expect(page.getByRole("heading", { level: 1, name: "Pantry" })).toBeVisible();
  await page.keyboard.press("n");
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await expect(sheet).toBeVisible();
  const material = sheet.getByRole("group", { name: "Material" });
  const pla = material.getByRole("button", { name: "PLA", exact: true });
  await pla.focus();
  await page.keyboard.press("ArrowRight");
  const plus = material.getByRole("button", { name: "PLA+", exact: true });
  await expect(plus).toBeFocused();
  await expect(plus).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowLeft");
  await expect(pla).toBeFocused();
  await expect(pla).toHaveAttribute("aria-pressed", "true");
  // One stop: Tab leaves the group instead of visiting its other thirteen chips.
  // "Other" opens a field of its own: arrowing past it must not pick it and pull the focus out of the chips.
  await material.getByRole("button", { name: "PVA", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  await expect(material.getByRole("button", { name: "Other" })).toBeFocused();
  await expect(sheet.getByRole("textbox", { name: "Other material" })).toHaveCount(0);
  await pla.focus();
  await page.keyboard.press("Tab");
  const inGroup = await page.evaluate(() => !!document.activeElement?.closest("[role=group][aria-label=Material]"));
  expect(inGroup).toBe(false);
  // Every chip is still in the page for a screen reader's swipe: only the Tab key skips them.
  expect(await material.getByRole("button").count()).toBeGreaterThan(10);
  // The colour swatches are one stop too, and the arrows pick one colour.
  const common = sheet.getByRole("radiogroup", { name: "Common colors" });
  const swatches = common.getByRole("radio");
  await swatches.first().focus();
  await page.keyboard.press("ArrowRight");
  await expect(swatches.nth(1)).toBeFocused();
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
