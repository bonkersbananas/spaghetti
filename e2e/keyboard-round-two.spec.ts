import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers.ts";

/**
 * The second keyboard pass (the laptop surfaces since the printer loop): each test pins a defect found walking them
 * without a mouse. Desktop only: the keyboard is the laptop's.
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

test("Enter on a focused button presses it, even with an attempt picked on the build page", async ({ page }) => {
  const id = await build(page, "Enter belongs to buttons");
  const first = await attempt(page, id, { outcome: "success", printedAt: Date.now() - 3_600_000 });
  // Opened from the Journal or Builds: that attempt is picked, which binds Enter to "open the picked attempt".
  await page.goto(`/builds/${id}?attempt=${first}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Enter belongs to buttons");
  const more = page.getByRole("button", { name: "Share build" });
  await more.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Only the two of you")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Attempt 1" })).toHaveCount(0);
});

test("'Keep it as its own' hands the focus to the card's next control, not <body>", async ({ page }) => {
  await bridgeFiles(page, "lonely-print-v1");
  await page.goto("/today");
  const card = page.locator("article").filter({ hasText: "lonely-print-v1" });
  const keep = card.getByRole("button", { name: "Keep it as its own" });
  await expect(keep).toBeVisible();
  await keep.focus();
  await page.keyboard.press("Enter");
  await expect(keep).toHaveCount(0);
  await expect.poll(() => card.evaluate((node) => node.contains(document.activeElement))).toBe(true);
  // The first control after where the question was ("Keep it as its own" was its second button), not one skipped.
  await expect(card.getByRole("button", { name: "Snap this print" })).toBeFocused();
});

test("Match prices: 'Use it' moves the focus on to the next row's buttons", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  await expect(field).toBeVisible();
  for (const name of ["PLA Basic black", "PLA Basic white"]) {
    await field.fill(name);
    await field.press("Enter");
    await expect(field).toHaveValue("");
  }
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  const offer = page.getByRole("button", { name: "Match prices" });
  await expect(offer).toBeVisible({ timeout: 20_000 });
  await offer.click();
  const sheet = page.getByRole("dialog", { name: "Match prices" });
  const use = sheet.getByRole("button", { name: "Use it" });
  await expect(use.first()).toBeVisible({ timeout: 20_000 });
  await use.first().focus();
  await page.keyboard.press("Enter");
  await expect(sheet.getByRole("status").first()).toBeVisible();
  // Not on the sheet's frame (where the answered row's button went) nor on <body>: on a control inside it.
  await expect
    .poll(() =>
      page.evaluate(() => document.activeElement?.closest("[role=dialog]") && document.activeElement?.tagName),
    )
    .toBe("BUTTON");
});

test("the photo strip has no tab stop that does nothing", async ({ page }) => {
  const id = await build(page, "Two photos");
  await photo(page, id, "tugboat.jpg");
  await photo(page, id, "portrait.jpg");
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Two photos");
  // The strip's own photos are reorderable list items: motion made the first one a tab stop of its own.
  await page.getByRole("link", { name: "Skip to content" }).focus();
  const stops: string[] = [];
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press("Tab");
    stops.push(await page.evaluate(() => document.activeElement?.tagName ?? "none"));
  }
  expect(stops).not.toContain("LI");
  // The carousel's scroller stays a stop (arrow keys scroll it), now with a name.
  await expect(page.getByRole("group", { name: /Photos/ })).toBeVisible();
});

test("the large photo view has no unnamed tab stop between Close and the arrows", async ({ page }) => {
  const id = await build(page, "Large and two");
  await photo(page, id, "tugboat.jpg");
  await photo(page, id, "portrait.jpg");
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Large and two");
  await page.getByRole("button", { name: "Enlarge picture 1 of 2" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: /Large and two/ })).toBeVisible();
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement;
      return e.tagName === "BUTTON" || e.tagName === "A" ? "control" : e.tagName;
    });
    expect(stop).toBe("control");
  }
});

test("Move to another build from an attempt's menu opens its sheet with the search field focused", async ({ page }) => {
  await build(page, "Menu target");
  // A print the printer filed: its attempt asks which build it is in.
  const { ownId: id, attemptId } = await bridgeFiles(page, "menu-hands-over-v1");
  const answered = await page.request.patch(`/api/attempts/${attemptId}`, {
    headers: { Origin: origin(page) },
    data: { endedAt: Date.now(), outcome: "success" },
  });
  expect(answered.ok()).toBe(true);
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("menu-hands-over-v1");
  // The sheet's code is warm by now, so it opens at once, while the menu is still closing.
  await page.waitForTimeout(2000);
  await page
    .getByRole("button", { name: /Options for attempt 1/ })
    .first()
    .focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Move to another build" }).focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  // The menu closes as the sheet opens: it must not take the focus back to its button under the sheet.
  await page.waitForTimeout(800);
  await expect(sheet.getByRole("searchbox", { name: "Search builds" })).toBeFocused();
  await page.keyboard.type("Menu target");
  await page.keyboard.press("Enter");
  await expect(page.getByText("Moved to Menu target")).toBeVisible();
});

test('cancelling the Move sheet opened from an attempt\'s menu puts the focus back on its "…" button', async ({
  page,
}) => {
  await build(page, "Cancel target");
  const { ownId: id, attemptId } = await bridgeFiles(page, "cancel-move-v1");
  const answered = await page.request.patch(`/api/attempts/${attemptId}`, {
    headers: { Origin: origin(page) },
    data: { endedAt: Date.now(), outcome: "success" },
  });
  expect(answered.ok()).toBe(true);
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("cancel-move-v1");
  await page.waitForTimeout(1500);
  const options = page.getByRole("button", { name: /Options for attempt 1/ }).first();
  await options.focus();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Move to another build" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(options).toBeFocused();
});

test("Enter opens the entry J picked, not a filter chip a click left focused without a ring", async ({ page }) => {
  const id = await build(page, "Journal pick");
  await attempt(page, id, { outcome: "failed", printedAt: Date.now() - 3_600_000 });
  await attempt(page, id, { outcome: "partial", printedAt: Date.now() - 1_800_000 });
  await page.goto("/journal");
  const chip = page.getByRole("button", { name: "Only failures" });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(page).toHaveURL(/outcome=failures/);
  // J walks the entries the filter leaves: pressed while they are still loading it picks nothing, and Enter then
  // presses the chip.
  await expect(page.getByRole("link", { name: /Journal pick attempt 1/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Started a build/ })).toHaveCount(0);
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/builds\//);
});

test("Enter presses a control Tab put a ring on, even after J picked an entry earlier", async ({ page }) => {
  const id = await build(page, "Journal tab");
  await attempt(page, id, { outcome: "failed", printedAt: Date.now() - 3_600_000 });
  await page.goto("/journal");
  const chip = page.getByRole("button", { name: "Only failures" });
  await expect(chip).toBeVisible();
  await page.keyboard.press("j");
  await chip.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/outcome=failures/);
  await expect(page).toHaveURL(/\/journal/);
});

test("Enter on a link ends a pending G: G, Enter, I does not go to Ideas", async ({ page }) => {
  await page.goto("/journal");
  await expect(page.getByRole("heading", { level: 1, name: "Journal" })).toBeVisible();
  await page.getByRole("link", { name: /^Today/ }).focus();
  await page.keyboard.press("g");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/today/);
  await page.keyboard.press("i");
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/today/);
});
