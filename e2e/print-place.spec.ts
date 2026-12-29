import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { SEED_USERS } from "../scripts/lib/local-app.ts";
import { middayZone } from "./clock.ts";
import { loseAnswer } from "./fixtures/answer-lost.ts";
import { slicerFile } from "./fixtures/slicer-file.ts";
import { clearIdeas, signIn } from "./helpers.ts";

/**
 * Which build a print belongs to (decision 0076): the printer bridge files a print in a build of its own, the app asks
 * "Which build is this?" (or puts it straight in the build it fits), a tap moves it with its photos, and Undo puts it
 * back as it was. On phones and desktops alike: it is answered standing at the printer as often as at the desk.
 */

const origin = (page: Page) => new URL(page.url()).origin;
const tokens: string[] = [];
let hadBridge = false;

test.beforeEach(async ({ page }) => {
  await signIn(page);
  hadBridge = !!(await (await page.request.get("/api/printer")).json()).bridge;
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
  // The test's bridge goes again where there was none.
  if (tokens.length && !hadBridge)
    await page.request.delete("/api/printer/bridge", { headers: { Origin: origin(page) } });
  // Leave no working token behind.
  const { agents } = await (await page.request.get("/api/agents")).json();
  for (const agent of agents)
    for (const token of agent.tokens)
      await page.request.delete(`/api/agents/${agent.id}/tokens/${token.id}`, { headers: { Origin: origin(page) } });
  tokens.splice(0);
});

async function bridgeToken(page: Page) {
  if (tokens[0]) return tokens[0];
  const made = await page.request.post("/api/agents", {
    headers: { Origin: origin(page) },
    data: { name: "Printer bridge", scopes: ["read", "attempts", "printer"] },
  });
  expect(made.ok()).toBe(true);
  const { token } = await made.json();
  tokens.push(token);
  // The bridge says it is there, as a real one does: only its agent's prints are matched (decision 0076).
  const told = await page.request.put("/api/printer/bridge", {
    headers: { Origin: origin(page), Authorization: `Bearer ${token}` },
    data: {},
  });
  expect(told.ok()).toBe(true);
  return token as string;
}

/**
 * A build started half an hour ago (or `startedAgo` ms) keeping a slicer file named `fileName`, as Spaghetti or Bambu
 * Studio left it. Started within two hours of a print, a build is a step likelier to be its home (decision 0076).
 */
async function buildKeeping(
  page: Page,
  title: string,
  fileName: string,
  { startedAgo = 30 * 60_000, stage = "building" }: { startedAgo?: number; stage?: "building" | "idea" } = {},
) {
  const id = crypto.randomUUID();
  const headers = { Origin: origin(page) };
  const made = await page.request.post("/api/items", {
    headers,
    data: { id, title, stage, createdAt: Date.now() - startedAgo },
  });
  expect(made.ok()).toBe(true);
  const bytes = slicerFile();
  const kept = await page.request.put(`/api/items/${id}/files/${crypto.randomUUID()}`, {
    headers,
    multipart: {
      name: fileName,
      size: String(bytes.length),
      plate: "1",
      plateCount: "1",
      prefill: "{}",
      file: { name: fileName, mimeType: "application/octet-stream", buffer: Buffer.from(bytes) },
    },
  });
  expect(kept.ok()).toBe(true);
  return id;
}

/** What the bridge does when a print starts: a build of its own, then the attempt with what the printer said. */
async function bridgeFiles(page: Page, name: string) {
  const headers = { Origin: origin(page), Authorization: `Bearer ${await bridgeToken(page)}` };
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
  const { attempt } = await filed.json();
  return { ownId, attemptId, itemId: attempt.itemId as string };
}

/** The build an attempt is in now, by the server. */
async function homeOf(page: Page, attemptId: string, ids: string[]) {
  for (const id of ids) {
    const response = await page.request.get(`/api/items/${id}`, { maxRedirects: 0 });
    if (!response.ok()) continue;
    const { item } = await response.json();
    const attempt = item.attempts.find((one: { id: string }) => one.id === attemptId);
    if (attempt) return { itemId: item.id as string, asking: !!attempt.print?.asking };
  }
  return null;
}

const DAYS = 24 * 60 * 60_000;

/**
 * Says a print worked as an agent (the bridge's token): only a person's answer settles "Which build is this?"
 * (decision 0104), so this is the way to have a print answered and still asking.
 */
async function answerAsAgent(page: Page, attemptId: string) {
  const answered = await page.request.patch(`/api/attempts/${attemptId}`, {
    headers: { Origin: origin(page), Authorization: `Bearer ${await bridgeToken(page)}` },
    data: { outcome: "success" },
  });
  expect(answered.ok()).toBe(true);
}

test("the build page asks which build a print is in one line: Yes puts it there, and Undo asks again", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  // One build keeps the print's file, another only has its name: close enough to ask, and the file is likelier.
  const planter = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  const balcony = await buildKeeping(page, "Planter v2", "balcony.gcode.3mf", { startedAgo: 3 * DAYS });
  const { ownId, attemptId, itemId } = await bridgeFiles(page, "planter-v2(2)");
  expect(itemId).toBe(ownId);

  await page.goto(`/builds/${ownId}`);
  const entry = page.locator(`[data-attempt-id="${attemptId}"]`);
  const question = entry.getByRole("region", { name: "Is this Herb planter?" });
  await expect(question).toBeVisible();
  await expect(question.getByText("Same file: planter-v2")).toBeVisible();
  const yes = question.getByRole("button", { name: "Yes" });
  // A real control of the system's size, not a link in a sentence: 32 px drawn, a thumb's 44 px on a phone.
  const box = await yes.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(32);
  if (isMobile) {
    const target = await yes.evaluate((node) => getComputedStyle(node, "::after").height);
    expect(Number.parseFloat(target)).toBeGreaterThanOrEqual(44);
  }
  await yes.click();

  // The printer's build went with it, and the page follows the print into the herb planter.
  await expect(page.getByText("Moved to Herb planter")).toBeVisible();
  // The toast names the build that went, as the Builds list showed it.
  await expect(page.getByText("planter-v2(2) was empty, so it's gone from Builds.")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/builds/${planter}`));
  await expect(page.getByRole("heading", { level: 1, name: "Herb planter" })).toBeVisible();
  await expect
    .poll(() => homeOf(page, attemptId, [planter, ownId, balcony]))
    .toEqual({
      itemId: planter,
      asking: false,
    });
  // The printer's own build is gone with it: its address leads to the herb planter.
  const merged = await page.request.get(`/api/items/${ownId}`, { maxRedirects: 0 });
  expect(merged.status()).toBe(308);
  expect(merged.headers().location).toBe(`/api/items/${planter}`);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => homeOf(page, attemptId, [planter, ownId, balcony])).toEqual({ itemId: ownId, asking: true });
  await page.goto(`/builds/${ownId}`);
  await expect(page.getByRole("region", { name: "Is this Herb planter?" })).toBeVisible();
});

test("opened from the Builds list, a printer's build that goes with its print leaves no way back to itself: back says Builds and goes there", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  await buildKeeping(page, "Planter v2", "balcony.gcode.3mf", { startedAgo: 3 * DAYS });
  const { ownId } = await bridgeFiles(page, "planter-v2(2)");

  // The page is opened from the list, as a person does: back would say where from.
  await page.goto("/builds");
  const card = page.getByRole("link", { name: /^planter-v2\(2\), attempt 1/ });
  if (isMobile) await card.tap();
  else await card.click();
  await expect(page).toHaveURL(new RegExp(`/builds/${ownId}`));
  const yes = page.getByRole("region", { name: "Is this Herb planter?" }).getByRole("button", { name: "Yes" });
  if (isMobile) await yes.tap();
  else await yes.click();
  await expect(page.getByRole("heading", { level: 1, name: "Herb planter" })).toBeVisible();

  // The page took the place of the build that went: back is the list it came from, not that build under its old name.
  const back = page.getByRole("link", { name: /^Builds/ }).first();
  await expect(back).toBeVisible();
  await expect(page.getByRole("link", { name: /^planter-v2\(2\)/ })).toHaveCount(0);
  if (isMobile) await back.tap();
  else await back.click();
  await expect(page).toHaveURL(/\/builds$/);
});

test("the print's card on Today and the Journal asks which build it is, next to How did it go: Yes files it for both people, Undo asks again", {
  tag: "@phone",
}, async ({ page, browser, isMobile }) => {
  const planter = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  await buildKeeping(page, "Planter v2", "balcony.gcode.3mf", { startedAgo: 3 * DAYS });
  const { ownId, attemptId } = await bridgeFiles(page, "planter-v2(2)");

  // Phones have no Today: the Journal's Now shows the print on the bed.
  const where = isMobile ? "/journal" : "/today";
  // Sam has the same screen open.
  const samContext = await browser.newContext({
    baseURL: origin(page),
    viewport: page.viewportSize(),
    isMobile,
    hasTouch: isMobile,
  });
  const sam = await samContext.newPage();
  await signIn(sam, SEED_USERS[1], origin(page));
  await sam.goto(where);

  await page.goto(where);
  const question = page.getByRole("region", { name: "Is this Herb planter?" });
  await expect(question).toBeVisible();
  // It is asked where the print is answered: the card's own "How did it go?" is right there.
  const card = page.locator("article").filter({ has: question });
  await expect(card.getByRole("button", { name: "How did it go?" })).toBeVisible();
  await expect(card.getByRole("heading", { name: "planter-v2(2)" })).toBeVisible();
  await expect(sam.getByRole("region", { name: "Is this Herb planter?" })).toBeVisible();

  const yes = question.getByRole("button", { name: "Yes" });
  if (isMobile) await yes.tap();
  else {
    // At the desk, by keyboard: the answer is a stop on the way through the card.
    await yes.focus();
    await expect(yes).toBeFocused();
    await page.keyboard.press("Enter");
  }
  // At once: the card is the herb planter's now, and the question is gone.
  await expect(page.getByText("Moved to Herb planter")).toBeVisible();
  await expect(question).toHaveCount(0);
  // The printer's build went with it: no card is called planter-v2(2) any more.
  await expect(page.getByRole("heading", { name: "planter-v2(2)" })).toHaveCount(0);
  await expect.poll(() => homeOf(page, attemptId, [planter, ownId])).toEqual({ itemId: planter, asking: false });
  // And for Sam too, by the change feed.
  await sam.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(sam.getByRole("region", { name: "Is this Herb planter?" })).toHaveCount(0);
  await expect(sam.getByRole("heading", { name: "planter-v2(2)" })).toHaveCount(0);
  await samContext.close();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => homeOf(page, attemptId, [planter, ownId])).toEqual({ itemId: ownId, asking: true });
  await expect(page.getByRole("region", { name: "Is this Herb planter?" })).toBeVisible();
});

test("“Another build” opens the sheet, likely builds first, and search finds the one to pick", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  const planter = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  const balcony = await buildKeeping(page, "Planter v2", "balcony.gcode.3mf", { startedAgo: 3 * DAYS });
  const shelf = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id: shelf, title: "Spice shelf", stage: "building", createdAt: Date.now() - 6 * DAYS },
  });
  const { ownId, attemptId } = await bridgeFiles(page, "planter-v2(2)");

  await page.goto(isMobile ? "/journal" : "/today");
  const question = page.getByRole("region", { name: "Is this Herb planter?" });
  await question.getByRole("button", { name: "Another build" }).click();
  const sheet = page.getByRole("dialog", { name: "Which build is this?" });
  // The other guess leads; the one passed over drops to its place among the builds in progress.
  await expect(sheet.getByText("Most likely")).toBeVisible();
  const other = sheet.getByRole("button", { name: /^Planter v2/ });
  const passed = sheet.getByRole("button", { name: /^Herb planter/ });
  await expect(other).toBeVisible();
  await expect(passed).toHaveCount(1);
  // Both read in the same frame: the sheet slides in, and two reads a moment apart see it at two heights.
  const [first, second] = [await other.elementHandle(), await passed.elementHandle()];
  const otherAbove = await page.evaluate(([a, b]) => a.getBoundingClientRect().y < b.getBoundingClientRect().y, [
    first,
    second,
  ] as const);
  expect(otherAbove).toBe(true);
  await expect(sheet.getByRole("button", { name: /^Spice shelf/ })).toBeAttached();

  const search = sheet.getByRole("searchbox", { name: "Search builds" });
  if (isMobile) {
    // Within the thumb's reach: the field is at the sheet's foot, under the list.
    const field = await search.boundingBox();
    const list = await sheet.getByRole("button", { name: /^Planter v2/ }).boundingBox();
    expect(field && list && field.y > list.y).toBe(true);
    await search.tap();
  } else await expect(search).toBeFocused();
  await search.fill("spice");
  await expect(sheet.getByRole("button", { name: /^Planter v2/ })).toHaveCount(0);
  if (isMobile) await sheet.getByRole("button", { name: /^Spice shelf/ }).tap();
  else await page.keyboard.press("Enter");

  await expect(sheet).toBeHidden();
  await expect(page.getByText("Moved to Spice shelf")).toBeVisible();
  await expect
    .poll(() => homeOf(page, attemptId, [shelf, planter, balcony, ownId]))
    .toEqual({ itemId: shelf, asking: false });
});

test("a print nothing matches asks “Which build?”, and search finds an idea to start with it", {
  tag: "@phone",
}, async ({ page }) => {
  const idea = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id: idea, title: "Spice jar lids", stage: "idea" },
  });
  const { ownId, attemptId } = await bridgeFiles(page, "cable-clip-v3");

  await page.goto(`/builds/${ownId}`);
  const entry = page.locator(`[data-attempt-id="${attemptId}"]`);
  // The build is named after the job already, so the line doesn't say the name again.
  await expect(entry.getByText("Nothing matched this print.")).toBeVisible();
  await entry.getByRole("button", { name: "Which build?" }).click();
  const sheet = page.getByRole("dialog", { name: "Which build is this?" });
  // "Its own build" answers it as it stands.
  await expect(sheet.getByRole("button", { name: /^Its own build/ })).toBeVisible();
  await sheet.getByRole("searchbox", { name: "Search builds" }).fill("jar lids");
  await sheet.getByRole("button", { name: /^Spice jar lids/ }).click();
  await expect(page.getByText("Moved to Spice jar lids")).toBeVisible();
  await expect.poll(() => homeOf(page, attemptId, [idea, ownId])).toEqual({ itemId: idea, asking: false });
  const { item } = await (await page.request.get(`/api/items/${idea}`)).json();
  expect(item.stage).toBe("building");
});

test("a print waiting for its answer asks on Today and the Journal: two as likely are both offered, one tap each", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  // Both keep the file: as likely as each other, so the question names both.
  const planter = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  const balcony = await buildKeeping(page, "Balcony planters", "planter-v2.gcode.3mf", { startedAgo: 3 * DAYS });
  const { ownId, attemptId } = await bridgeFiles(page, "planter-v2(2)");

  await page.goto(isMobile ? "/journal" : "/today");
  const question = page.getByRole("region", { name: "Is this Herb planter or Balcony planters?" });
  await expect(question).toBeVisible();
  await expect(question.getByText("Both print planter-v2.")).toBeVisible();
  await question.getByRole("button", { name: "Balcony planters" }).click();
  await expect(page.getByText("Moved to Balcony planters")).toBeVisible();
  // Placed: nothing is left to ask, so the card goes (the Journal's rows still name the build until they refresh).
  await expect(question).toHaveCount(0);
  // Undo while the toast is up (6 s): the question is back.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => homeOf(page, attemptId, [balcony, planter, ownId])).toEqual({ itemId: ownId, asking: true });
  await expect(page.getByRole("region", { name: "Is this Herb planter or Balcony planters?" })).toBeVisible();
});

test("saying how it went answers the question too: it stays where it is, and Today and the Journal stop asking (decision 0104)", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  await buildKeeping(page, "Balcony planters", "planter-v2.gcode.3mf", { startedAgo: 3 * DAYS });
  const { ownId, attemptId } = await bridgeFiles(page, "planter-v2(2)");
  await page.goto(isMobile ? "/journal" : "/today");
  const question = page.getByRole("region", { name: "Is this Herb planter or Balcony planters?" });
  await expect(question).toBeVisible();

  // People answer "How did it go?" first: the print is off the bed, and stays in its own build.
  const answered = await page.request.patch(`/api/attempts/${attemptId}`, {
    headers: { Origin: origin(page) },
    data: { outcome: "success" },
  });
  expect(answered.ok()).toBe(true);
  await page.reload();
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  await expect(page.getByRole("region", { name: /^Is this / })).toHaveCount(0);
  await expect.poll(() => homeOf(page, attemptId, [ownId])).toEqual({ itemId: ownId, asking: false });
});

// "5 h ago" is only written inside the browser's own day: give this browser a zone where it is about midday, whatever
// the hour of the run.
test.describe("with the day well under way", () => {
  test.use({ timezoneId: middayZone() });

  test("two builds with one title are asked once, each button showing its cover and tries and when it last printed", {
    tag: "@phone",
  }, async ({ page }) => {
    // A name printed twice made two builds with one title (Monday's "Mystic Fox"): both keep the file, as likely as each other.
    const older = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf", { startedAgo: 2 * DAYS });
    const newer = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
    for (const [id, ago] of [
      [older, 5 * 60 * 60_000],
      [newer, 40 * 60_000],
    ] as const)
      await page.request.post(`/api/items/${id}/attempts`, {
        headers: { Origin: origin(page) },
        data: { id: crypto.randomUUID(), printedAt: Date.now() - ago },
      });
    const { ownId, attemptId } = await bridgeFiles(page, "planter-v2(2)");

    await page.goto(`/builds/${ownId}`);
    const question = page.locator(`[data-attempt-id="${attemptId}"]`).getByRole("region", {
      name: "Which Herb planter is this?",
    });
    await expect(question).toBeVisible();
    await expect(question.getByText("Two builds have this name.")).toBeVisible();
    // The buttons say which is which by a fact and the cover (the name stays in their accessible names).
    const earlier = question.getByRole("button", { name: /^1 try 5 h ago Herb planter$/ });
    const later = question.getByRole("button", { name: /^1 try 40 min ago Herb planter$/ });
    await expect(earlier).toBeVisible();
    await expect(later).toBeVisible();
    await later.click();
    await expect(page.getByText("Moved to Herb planter")).toBeVisible();
    await expect.poll(() => homeOf(page, attemptId, [newer, older, ownId])).toEqual({ itemId: newer, asking: false });
  });
});

test("the Journal's row for a print still asking shows the same line under its card, and Yes files it", async ({
  page,
  isMobile,
}) => {
  // Phones: the Journal's Now asks for a recent print, and its row is left out of the notebook under it.
  test.skip(isMobile, "the desktop Journal's row");
  const planter = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  await buildKeeping(page, "Planter v2", "balcony.gcode.3mf", { startedAgo: 3 * DAYS });
  const { ownId, attemptId } = await bridgeFiles(page, "planter-v2(2)");
  await answerAsAgent(page, attemptId);

  await page.goto("/journal");
  const question = page.getByRole("region", { name: "Is this Herb planter?" });
  await expect(question).toBeVisible();
  // Right under the card, not inside its link.
  expect(await question.evaluate((node) => node.closest("a"))).toBeNull();
  await question.getByRole("button", { name: "Yes" }).click();
  await expect(page.getByText("Moved to Herb planter")).toBeVisible();
  await expect(question).toHaveCount(0);
  await expect.poll(() => homeOf(page, attemptId, [planter, ownId])).toEqual({ itemId: planter, asking: false });
});

test("the attempt's sheet asks it too: answering the outcome answers the question, and the print stays", {
  tag: "@phone",
}, async ({ page }) => {
  const planter = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  await buildKeeping(page, "Planter v2", "balcony.gcode.3mf", { startedAgo: 3 * DAYS });
  const { ownId, attemptId } = await bridgeFiles(page, "planter-v2(2)");

  // "How did it go?" from Today or the Journal lands here.
  await page.goto(`/builds/${ownId}?attempt=${attemptId}&finish=1`);
  const sheet = page.getByRole("dialog", { name: /attempt 1$/i });
  const question = sheet.getByRole("region", { name: "Is this Herb planter?" });
  await expect(question).toBeVisible();
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect(sheet.getByRole("radio", { name: "Worked", checked: true })).toBeVisible();
  // Saying how it went is the answer: the question is gone, and nothing moved.
  await expect(question).toHaveCount(0);
  await expect
    .poll(async () => {
      const { item } = await (await page.request.get(`/api/items/${ownId}`)).json();
      const attempt = item.attempts.find((one: { id: string }) => one.id === attemptId);
      return [attempt?.outcome, !!attempt?.print?.asking];
    })
    .toEqual(["success", false]);
  expect((await page.request.get(`/api/items/${planter}`)).ok()).toBe(true);
  await expect.poll(() => homeOf(page, attemptId, [ownId, planter])).toEqual({ itemId: ownId, asking: false });
});

test("phones: the action bar's sheet over the printer's own build: Yes follows the print, the page doesn't turn into a deleted build", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  test.skip(!isMobile, "The action bar is the phone's.");
  const planter = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  await buildKeeping(page, "Planter v2", "balcony.gcode.3mf", { startedAgo: 3 * DAYS });
  const { ownId } = await bridgeFiles(page, "planter-v2(2)");
  await page.goto(`/builds/${ownId}`);
  await page.getByRole("button", { name: "How did it go?" }).last().click();
  const sheet = page.getByRole("dialog");
  await sheet.getByRole("region", { name: "Is this Herb planter?" }).getByRole("button", { name: "Yes" }).click();
  await expect(page.getByText("Moved to Herb planter")).toBeVisible();
  // The build the print left goes with it: the page behind follows the print, as it did before the sheet was shared.
  await expect(page).toHaveURL(new RegExp(`/builds/${planter}`));
  await expect(page.getByText("This build was deleted")).toHaveCount(0);
});

test("a print that really is new is answered in one tap: “Keep it as its own”, with Undo", { tag: "@phone" }, async ({
  page,
}) => {
  const { ownId, attemptId } = await bridgeFiles(page, "cable-clip-v3");
  await page.goto(`/builds/${ownId}`);
  const entry = page.locator(`[data-attempt-id="${attemptId}"]`);
  await entry.getByRole("button", { name: "Keep it as its own" }).click();
  await expect(page.getByText("Kept in its own build")).toBeVisible();
  await expect(entry.getByText("Nothing matched this print.")).toHaveCount(0);
  await expect.poll(() => homeOf(page, attemptId, [ownId])).toEqual({ itemId: ownId, asking: false });
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(entry.getByText("Nothing matched this print.")).toBeVisible();
  await expect.poll(() => homeOf(page, attemptId, [ownId])).toEqual({ itemId: ownId, asking: true });
});

test("a print the app placed says why, and “Not this build?” moves it with one tap", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  // Only one build keeps the ring's file, and it was started just before: the print goes straight in.
  const glass = await buildKeeping(page, "UÖBF glass markers", "UOBF-fit-test-ring.3mf");
  const coasters = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id: coasters, title: "Cork coasters", stage: "building" },
  });
  const { ownId, attemptId, itemId } = await bridgeFiles(page, "UOBF-fit-test-ring(2)");
  expect(itemId).toBe(glass);

  // The printer's build went into the glass markers: its address leads there, and the page takes the real one.
  await page.goto(`/builds/${ownId}`);
  await expect(page).toHaveURL(new RegExp(`/builds/${glass}`));
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("UÖBF glass markers");
  const entry = page.locator(`[data-attempt-id="${attemptId}"]`);
  await expect(entry.getByText("Filed here: it printed UOBF-fit-test-ring, this build's file.")).toBeVisible();
  const notThis = entry.getByRole("button", { name: "Not this build?" });
  if (isMobile) {
    // Words in a sentence, with a thumb's target all the same.
    const target = await notThis.evaluate((node) => getComputedStyle(node, "::after").height);
    expect(Number.parseFloat(target)).toBeGreaterThanOrEqual(44);
  }
  await notThis.click();

  const sheet = page.getByRole("dialog", { name: "Move attempt 1" });
  await expect(sheet.getByText("The printer calls it UOBF-fit-test-ring(2).", { exact: false })).toBeVisible();
  await sheet.getByRole("button", { name: /^Cork coasters/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText("Moved to Cork coasters")).toBeVisible();
  await expect
    .poll(() => homeOf(page, attemptId, [coasters, glass, ownId]))
    .toEqual({
      itemId: coasters,
      asking: false,
    });
  // The glass markers' page no longer shows it.
  await expect(entry).toHaveCount(0);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect
    .poll(() => homeOf(page, attemptId, [coasters, glass, ownId]))
    .toEqual({
      itemId: glass,
      asking: false,
    });
  await expect(entry.getByText("Filed here: it printed UOBF-fit-test-ring, this build's file.")).toBeVisible();
});

test("Undo while the 'is the build gone?' question is still out brings no toast back and follows nothing", async ({
  page,
}) => {
  const glass = await buildKeeping(page, "UÖBF glass markers", "UOBF-fit-test-ring.3mf");
  const coasters = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id: coasters, title: "Cork coasters", stage: "building" },
  });
  const { ownId, attemptId } = await bridgeFiles(page, "UOBF-fit-test-ring(2)");
  await page.goto(`/builds/${ownId}`);
  await expect(page).toHaveURL(new RegExp(`/builds/${glass}`));
  const entry = page.locator(`[data-attempt-id="${attemptId}"]`);
  await expect(entry).toBeVisible();

  // The server answers that no build is left behind (its rule is wider than the page's guess), and the page asks
  // whether the build is gone: that answer is held until after Undo.
  await page.route(new RegExp(`/api/attempts/${attemptId}/move$`), async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), from: null } });
  });
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const asked = new Promise<void>((resolve) => {
    void page.route(new RegExp(`/api/items/${glass}$`), async (route) => {
      resolve();
      await gate;
      await route.fulfill({ status: 404, json: { error: { code: "not_found", message: "Gone." } } });
    });
  });
  await entry.getByRole("button", { name: "Not this build?" }).click();
  await page
    .getByRole("dialog", { name: "Move attempt 1" })
    .getByRole("button", { name: /^Cork coasters/ })
    .click();
  await expect(page.getByText("Moved to Cork coasters")).toBeVisible();
  await asked;
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByText("Moved to Cork coasters")).toHaveCount(0);
  await expect.poll(() => homeOf(page, attemptId, [coasters, glass, ownId])).toMatchObject({ itemId: glass });
  release();
  // Nothing speaks after the Undo, the page stays on its build, and the print is where it was.
  await page.waitForTimeout(1500);
  await expect(page.getByText("gone from Builds")).toHaveCount(0);
  await expect(page.getByText("Moved to Cork coasters")).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/builds/${glass}`));
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("UÖBF glass markers");
  await expect(page.locator(`[data-attempt-id="${attemptId}"]`)).toBeVisible();
});

test("a print from the printer names nobody until someone says who started it, with Undo", { tag: "@phone" }, async ({
  page,
}) => {
  // Two builds keep its file, so the printer asks which: who started it is never a second question beside that.
  await buildKeeping(page, "Desk cable clips", "cable-clip-v3.gcode.3mf");
  await buildKeeping(page, "Cable clips for the shelf", "cable-clip-v3.gcode.3mf");
  // Alex paired the bridge (its token is Alex's), but the print is the printer's: nobody is named for it.
  const { ownId, attemptId } = await bridgeFiles(page, "cable-clip-v3(2)");
  await page.goto(`/builds/${ownId}`);
  const entry = page.locator(`[data-attempt-id="${attemptId}"]`);
  const nobody = entry.getByRole("button", { name: "From the printer. Say who started it" });
  await expect(nobody).toBeVisible();
  await expect(entry.getByRole("img", { name: /Alex Rivera/ })).toHaveCount(0);
  // The build the printer made says so too, and the question stays the only question on it.
  await expect(page.getByText(/^Made by the printer/)).toBeVisible();
  await expect(page.getByRole("region", { name: /^Is this / })).toBeVisible();

  const startedBy = async () =>
    (await (await page.request.get(`/api/items/${ownId}`)).json()).item.attempts[0].startedBy as string | null;

  await nobody.click();
  const picker = page.getByRole("dialog", { name: "Who started it?" });
  await picker.getByRole("button", { name: "Sam Okafor" }).click();
  await expect(picker).toBeHidden();
  await expect(page.getByText("Started by Sam Okafor")).toBeVisible();
  const sam = entry.getByRole("button", { name: "Sam Okafor · from the printer. Change who started it" });
  await expect(sam).toBeVisible();
  await expect.poll(startedBy).not.toBeNull();

  // Undo: the printer's again.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(nobody).toBeVisible();
  await expect.poll(startedBy).toBeNull();

  // Naming yourself, after a reload: it holds.
  await nobody.click();
  await picker.getByRole("button", { name: "You" }).click();
  await expect(page.getByText("Started by you")).toBeVisible();
  await page.reload();
  await expect(
    entry.getByRole("button", { name: "Alex Rivera · from the printer. Change who started it" }),
  ).toBeVisible();
});

test("Today counts only what is on the bed: an answered print that asks which build waits under “Which build?”", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Phones have no Today: the Journal's Now block has no counts.");
  const headers = { Origin: origin(page) };
  for (const title of ["First plate", "Second plate"]) {
    const id = crypto.randomUUID();
    await page.request.post("/api/items", { headers, data: { id, title, stage: "building" } });
    const made = await page.request.post(`/api/items/${id}/attempts`, {
      headers,
      data: {
        id: crypto.randomUUID(),
        outcome: null,
        printedAt: Date.now() - 10 * 60_000,
        settings: { estimatedMinutes: 120 },
      },
    });
    expect(made.ok()).toBe(true);
  }
  const { attemptId } = await bridgeFiles(page, "cable-clip-v3");
  await answerAsAgent(page, attemptId);

  await page.goto("/today");
  const bed = page.getByRole("region", { name: "On the bed" });
  await expect(bed.getByRole("heading", { name: "First plate" })).toBeVisible();
  await expect(bed.getByRole("heading", { name: "cable-clip-v3" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "On the bed" })).toContainText("2");
  await expect(bed.getByRole("article")).toHaveCount(2);
  const which = page.getByRole("region", { name: /^Which build\?/ });
  await expect(which.getByRole("article")).toHaveCount(1);
});

test("a hand-logged print is off the bed once the printer reports a later one", async ({ page }) => {
  const headers = { Origin: origin(page) };
  const handItem = crypto.randomUUID();
  await page.request.post("/api/items", { headers, data: { id: handItem, title: "Hand logged", stage: "building" } });
  await page.request.post(`/api/items/${handItem}/attempts`, {
    headers,
    data: {
      id: crypto.randomUUID(),
      outcome: null,
      printedAt: Date.now() - 60 * 60_000,
      settings: { estimatedMinutes: 240 },
    },
  });
  const { attemptId } = await bridgeFiles(page, "planter-v2(2)");
  const told = await page.request.put("/api/printer/bridge", {
    headers: { ...headers, Authorization: `Bearer ${await bridgeToken(page)}` },
    data: { printerState: "printing", progress: { attemptId, percent: 12, remainingMinutes: 30 } },
  });
  expect(told.ok()).toBe(true);

  const attempts = (await (await page.request.get(`/api/items/${handItem}`)).json()).item.attempts;
  expect(attempts[0].endedAt).not.toBeNull();
  await page.goto("/today");
  const card = page.getByRole("article").filter({ hasText: "Hand logged" });
  await expect(card.getByText(/Off the bed at .*\s*·\s*how did it go\?/)).toBeVisible();
  await expect(card.getByRole("progressbar")).toHaveCount(0);
});

test("an identical reprint joins the build that still asks, which stays one question: answering it takes every print, Undo brings them all back (decision 0107)", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  const idea = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id: idea, title: "New Year headband", stage: "idea" },
  });
  const first = await bridgeFiles(page, "Haarreif_2027x");
  const second = await bridgeFiles(page, "Haarreif_2027x");
  const third = await bridgeFiles(page, "Haarreif_2027x");
  // The reprints are attempts 2 and 3 of the first print's build, not builds of their own.
  expect([second.itemId, third.itemId]).toEqual([first.ownId, first.ownId]);

  await page.goto(`/builds/${first.ownId}`);
  // One question for the whole build, on the print that began it.
  const ask = page.getByRole("button", { name: "Which build?" });
  await expect(ask).toHaveCount(1);
  await expect(
    page.locator(`[data-attempt-id="${first.attemptId}"]`).getByRole("button", { name: "Which build?" }),
  ).toBeVisible();
  await expect(page.locator(`[data-attempt-id="${second.attemptId}"]`)).toBeVisible();
  await expect(page.locator(`[data-attempt-id="${third.attemptId}"]`)).toBeVisible();

  await ask.click();
  const sheet = page.getByRole("dialog", { name: "Which build is this?" });
  await sheet.getByRole("searchbox", { name: "Search builds" }).fill("headband");
  const pick = sheet.getByRole("button", { name: /^New Year headband/ });
  if (isMobile) await pick.tap();
  else await pick.click();
  await expect(page.getByText("Moved to New Year headband")).toBeVisible();
  const all = [first.attemptId, second.attemptId, third.attemptId];
  for (const attemptId of all) {
    await expect.poll(() => homeOf(page, attemptId, [idea, first.ownId])).toEqual({ itemId: idea, asking: false });
  }

  await page.getByRole("button", { name: "Undo" }).click();
  for (const attemptId of all) {
    await expect
      .poll(() => homeOf(page, attemptId, [idea, first.ownId]))
      .toEqual({ itemId: first.ownId, asking: attemptId === first.attemptId });
  }
});

test("a long build that still asks keeps its question in view: only the prints between fold", {
  tag: "@phone",
}, async ({ page }) => {
  const first = await bridgeFiles(page, "Party_crown_2027x");
  for (let n = 0; n < 6; n++) await bridgeFiles(page, "Party_crown_2027x");
  await page.goto(`/builds/${first.ownId}`);
  const asked = page.locator(`[data-attempt-id="${first.attemptId}"]`);
  await expect(asked.getByRole("button", { name: "Which build?" })).toBeVisible();
  const list = page.getByRole("list", { name: "Attempts, newest first" });
  await expect(list.locator("[data-attempt-id]")).toHaveCount(4);
  // Opening its sheet leaves the rest folded: it was on screen already.
  // By its corner: the question's own buttons sit over the middle.
  await asked.getByRole("button", { name: /^Attempt 1: / }).click({ position: { x: 6, y: 20 } });
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(list.locator("[data-attempt-id]")).toHaveCount(4);
  // Answered, it stays where it was.
  await asked.getByRole("button", { name: "Keep it as its own" }).click();
  await expect(asked.getByRole("button", { name: "Which build?" })).toHaveCount(0);
  await expect(asked).toBeVisible();
  await expect(list.locator("[data-attempt-id]")).toHaveCount(4);
  await list.getByRole("button", { name: "3 attempts between" }).click();
  await expect(list.locator("[data-attempt-id]")).toHaveCount(7);
});

test("one attempt alone beside the print that asks keeps its row, and a reprint's frame stays small while that print's leads", {
  tag: "@phone",
}, async ({ page }) => {
  const headers = { Origin: origin(page) };
  const asks = await bridgeFiles(page, "Party_sash_2027x");
  // Two older tries, a person's: the print that asks is attempt 3 of what will be seven.
  for (const days of [3, 2])
    await page.request.post(`/api/items/${asks.ownId}/attempts`, {
      headers,
      data: { id: crypto.randomUUID(), outcome: "partial", printedAt: Date.now() - days * DAYS },
    });
  const reprints = [];
  // The third is another plate of the file: another thing, so its frame leads.
  for (const plate of ["", "", "_plate_2", ""]) reprints.push(await bridgeFiles(page, `Party_sash_2027x${plate}`));
  const newest = reprints[3];
  if (!newest) throw new Error("Four reprints");
  expect(newest.itemId).toBe(asks.ownId);
  const picture = { name: "frame.jpg", mimeType: "image/jpeg", buffer: readFileSync("e2e/fixtures/tugboat.jpg") };
  const bridge = { ...headers, Authorization: `Bearer ${await bridgeToken(page)}` };
  // A person's photo leads the page; each of the two prints has the printer's frame.
  for (const [as, attemptId] of [
    [headers, null],
    [bridge, asks.attemptId],
    [bridge, reprints[1]?.attemptId],
    [bridge, reprints[2]?.attemptId],
  ] as const) {
    const sent = await page.request.put(`/api/items/${asks.ownId}/photos/${crypto.randomUUID()}`, {
      headers: as,
      multipart: {
        width: "1600",
        height: "900",
        color: "#4b453c",
        ...(attemptId ? { attemptId } : {}),
        large: picture,
        thumb: picture,
      },
    });
    expect(sent.ok()).toBe(true);
  }

  await page.goto(`/builds/${asks.ownId}`);
  const list = page.getByRole("list", { name: "Attempts, newest first" });
  await expect(list.getByRole("heading", { name: "Attempt 4" })).toBeVisible();
  await expect(list.locator("[data-attempt-id]")).toHaveCount(5);
  await expect(page.getByRole("button", { name: "2 earlier attempts", exact: true })).toBeVisible();

  const widthOf = async (attemptId = "") =>
    (await list.locator(`[data-attempt-id="${attemptId}"] [data-photo-id]`).boundingBox())?.width ?? 0;
  expect(await widthOf(reprints[1]?.attemptId)).toBeLessThan(100);
  expect(await widthOf(asks.attemptId)).toBeGreaterThan(200);
  expect(await widthOf(reprints[2]?.attemptId)).toBeGreaterThan(200);
  // A reprint without a picture has no empty row in its place.
  await expect(list.locator(`[data-attempt-id="${newest.attemptId}"] div:empty`)).toHaveCount(0);
  await expect(
    list
      .locator(`[data-attempt-id="${newest.attemptId}"]`)
      .getByText("Same print as attempt 3. It moves with that one."),
  ).toBeVisible();
});

test("the same file printed again and again is one card in the Journal, each print a tap away, and one answer in Search", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = [];
  for (let n = 0; n < 4; n++) prints.push(await bridgeFiles(page, "Paper_lantern_2027x"));
  const [first] = prints;
  if (!first) throw new Error("Four prints");
  for (const { attemptId } of prints)
    await page.request.patch(`/api/attempts/${attemptId}`, {
      headers: { Origin: origin(page) },
      data: { outcome: "success" },
    });
  // One more with something to say keeps a card of its own.
  const noted = await bridgeFiles(page, "Paper_lantern_2027x");
  await page.request.patch(`/api/attempts/${noted.attemptId}`, {
    headers: { Origin: origin(page) },
    data: { outcome: "success", note: "Turned it off early" },
  });
  // And one somebody photographed.
  const photographed = await bridgeFiles(page, "Paper_lantern_2027x");
  await page.request.patch(`/api/attempts/${photographed.attemptId}`, {
    headers: { Origin: origin(page) },
    data: { outcome: "success" },
  });
  const picture = { name: "lantern.jpg", mimeType: "image/jpeg", buffer: readFileSync("e2e/fixtures/tugboat.jpg") };
  const sent = await page.request.put(`/api/items/${photographed.itemId}/photos/${crypto.randomUUID()}`, {
    headers: { Origin: origin(page) },
    multipart: {
      width: "1600",
      height: "1200",
      color: "#aabbcc",
      attemptId: photographed.attemptId,
      large: picture,
      thumb: picture,
    },
  });
  expect(sent.ok()).toBe(true);

  await page.goto("/journal");
  await expect(page.getByText(/^And 3 more (today|that day), the same print$/)).toBeVisible();
  await expect(page.getByText("Turned it off early")).toBeVisible();
  await page.getByRole("link", { name: /^Attempt 1, / }).click();
  await expect(page).toHaveURL(new RegExp(`/builds/${first.ownId}\\?attempt=${first.attemptId}`));

  await page.goto("/search?q=lantern");
  const worked = page.getByRole("region", { name: "What worked" });
  await expect(worked.getByRole("listitem")).toHaveCount(3);
  await expect(worked.getByText(/4 prints alike · last /)).toBeVisible();
  await worked.getByRole("button", { name: "Show all 6" }).click();
  await expect(worked.getByRole("listitem")).toHaveCount(6);
});

test("prints alike in Search are said by the newest one, though an older one's name matches better", async ({
  page,
}) => {
  const first = await bridgeFiles(page, "Paper_lantern_2028x");
  const copy = await bridgeFiles(page, "Paper_lantern_2028x(2)");
  expect(copy.itemId).toBe(first.itemId);
  for (const { attemptId } of [first, copy])
    await page.request.patch(`/api/attempts/${attemptId}`, {
      headers: { Origin: origin(page) },
      data: { outcome: "success" },
    });
  const { attempts } = await (await page.request.get("/api/search?q=lantern")).json();
  expect(attempts.map((hit: { attempt: { id: string } }) => hit.attempt.id)).toEqual([first.attemptId, copy.attemptId]);

  await page.goto("/search?q=lantern");
  const worked = page.getByRole("region", { name: "What worked" });
  await expect(worked.getByText(/2 prints alike · last /)).toBeVisible();
  await expect(worked.getByRole("listitem")).toHaveCount(1);
  await expect(worked.locator(`a[href*="${copy.attemptId}"]`).first()).toBeVisible();
  // Opened, the first row it brings in takes the focus: here the older print, above the one that was in view.
  await worked.getByRole("button", { name: "Show all 2" }).click();
  await expect(worked.getByRole("listitem")).toHaveCount(2);
  await expect(worked.locator(`a[href*="${first.attemptId}"]`).first()).toBeFocused();
});

test("in a run, what is said while the move is still on its way stays said, and the move's toast leaves Next free", {
  tag: "@phone",
}, async ({ page, isMobile }) => {
  // Two builds keep the file, so each print asks which; both are off the bed, waiting to be judged.
  const planter = await buildKeeping(page, "Herb planter", "planter-v2.gcode.3mf");
  await buildKeeping(page, "Balcony planters", "planter-v2.gcode.3mf", { startedAgo: 3 * DAYS });
  const prints: Awaited<ReturnType<typeof bridgeFiles>>[] = [];
  for (const ago of [60, 30]) {
    const filed = await bridgeFiles(page, "planter-v2(2)");
    const ended = await page.request.patch(`/api/attempts/${filed.attemptId}`, {
      headers: { Origin: origin(page), Authorization: `Bearer ${await bridgeToken(page)}` },
      data: { endedAt: Date.now() - ago * 60_000 },
    });
    expect(ended.ok()).toBe(true);
    prints.push(filed);
  }
  const [first] = prints as [(typeof prints)[number]];
  const saved = async () => {
    const { item } = await (await page.request.get(`/api/items/${planter}`)).json();
    const attempt = item.attempts.find((one: { id: string }) => one.id === first.attemptId);
    return [attempt?.outcome, attempt?.note];
  };

  await page.goto("/printer");
  await page.getByRole("button", { name: "2 to answer" }).click();
  const sheet = page.getByRole("dialog");
  // The server does the move at once; its answer, made before anything was said about the print, comes late.
  let answer = () => {};
  const held = new Promise<void>((resolve) => {
    answer = resolve;
  });
  await page.route(`**/api/attempts/${first.attemptId}/move`, async (route) => {
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await sheet.getByRole("button", { name: "Herb planter" }).click();
  await sheet.getByRole("radio", { name: "Partly" }).click();
  await sheet.getByRole("textbox", { name: "Note" }).fill("One hook warped");
  await expect.poll(saved).toEqual(["partial", "One hook warped"]);
  const moved = page.waitForResponse(`**/api/attempts/${first.attemptId}/move`);
  answer();
  await moved;
  await page.waitForTimeout(300);
  // Looked at once, not waited for: the next read of the build would put it right again and hide the slip.
  expect(await sheet.getByRole("radio", { name: "Partly" }).getAttribute("aria-checked")).toBe("true");
  expect(await sheet.getByRole("textbox", { name: "Note" }).inputValue()).toBe("One hook warped");

  // The move's toast is up, and the run's button is still the thing under a press.
  await expect(page.getByText("Moved to Herb planter")).toBeVisible();
  const next = sheet.getByRole("button", { name: /^Next/ });
  if (!isMobile) {
    const panel = await sheet.boundingBox();
    await expect
      .poll(async () => {
        const now = await page.locator("[data-sonner-toast]").first().boundingBox();
        return now && panel ? now.x + now.width <= panel.x : false;
      })
      .toBe(true);
  }
  await next.click();
  await expect(sheet.getByRole("button", { name: "Herb planter" })).toBeVisible();
  // A dialog opened over the panel has its own foot: the toast goes back to its corner, clear of it.
  if (!isMobile) {
    await sheet.getByRole("button", { name: "Another build" }).click();
    await expect(page.getByRole("dialog", { name: "Which build is this?" })).toBeVisible();
    await expect
      .poll(async () => {
        const box = await page.locator("[data-sonner-toast]").first().boundingBox();
        return box ? Math.round(box.x + box.width) : null;
      })
      .toBeGreaterThan((page.viewportSize()?.width ?? 0) - 40);
    await page.keyboard.press("Escape");
  }
  expect(await saved()).toEqual(["partial", "One hook warped"]);
});

/** Prints off the bed, the oldest first: the same file again and again, filed as the bridge files them (decision 0107). */
async function offTheBed(page: Page, names: string[]) {
  const prints: Awaited<ReturnType<typeof bridgeFiles>>[] = [];
  for (const [index, name] of names.entries()) {
    const filed = await bridgeFiles(page, name);
    const ended = await page.request.patch(`/api/attempts/${filed.attemptId}`, {
      headers: { Origin: origin(page), Authorization: `Bearer ${await bridgeToken(page)}` },
      data: { endedAt: Date.now() - (60 - index) * 60_000 },
    });
    expect(ended.ok()).toBe(true);
    prints.push(filed);
  }
  return prints;
}

/** Each print's outcome on the server, in the order they were filed. */
const outcomes = async (page: Page, prints: Array<{ ownId: string; attemptId: string }>) => {
  const all: Array<{ id: string; outcome: string | null }> = [];
  for (const id of new Set(prints.map((one) => one.ownId))) {
    const response = await page.request.get(`/api/items/${id}`);
    if (response.ok()) all.push(...(await response.json()).item.attempts);
  }
  return prints.map((one) => all.find((attempt) => attempt.id === one.attemptId)?.outcome ?? null);
};

async function openRun(page: Page, count: number) {
  await page.goto("/printer");
  await page.getByRole("button", { name: `${count} to answer` }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  return sheet;
}

test("three identical prints are answered with one tap, one is taken out, and Undo takes the answer back", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small(2)", "desk-hook-small"]);
  const sheet = await openRun(page, 3);
  await expect(sheet.getByText("3 of the same")).toBeVisible();
  await expect(sheet.getByText("How did these 3 go?")).toBeVisible();
  // The build's one question is asked here too.
  await expect(sheet.getByRole("button", { name: "Keep it as its own" })).toBeVisible();
  // Nothing comes after them, so the button ends the run.
  await expect(sheet.getByRole("button", { name: /^Done/ })).toBeVisible();

  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "success", "success"]);
  await expect(sheet.getByText("3 marked Worked")).toBeVisible();
  await sheet.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual([null, null, null]);

  // Taken out before the tap: it is not judged, and the count says so.
  await sheet.getByRole("button", { name: "Attempt 2" }).click();
  await expect(sheet.getByText("How did these 2 go?")).toBeVisible();
  await expect(sheet.getByText("1 more waiting")).toBeVisible();
  await sheet.getByRole("radio", { name: "Partly" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["partial", null, "partial"]);
  // Put back in after the tap it takes the others' answer; taken out again it gives it up.
  await sheet.getByRole("button", { name: "Attempt 2, on its own" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["partial", "partial", "partial"]);
  await sheet.getByRole("button", { name: "Attempt 2" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["partial", null, "partial"]);

  await sheet.getByRole("button", { name: /^Next/ }).click();
  // Its own step, the sheet as for any one print; the two before can still be taken back.
  await expect(sheet.getByText(/^Attempt 2 · off the bed/)).toBeVisible();
  await expect(sheet.getByRole("textbox", { name: "Note" })).toBeVisible();
  await expect(page.getByText("2 prints marked Partly")).toBeVisible();
  await page.locator("[data-sonner-toast]").getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual([null, null, null]);
  // They wait again, and the run comes back to them: together, after this one.
  await expect(sheet.getByText("2 more waiting")).toBeVisible();
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await page.waitForTimeout(400);
  await sheet.getByRole("button", { name: /^Next/ }).click();
  await expect(sheet.getByText("How did these 2 go?")).toBeVisible();
  await page.waitForTimeout(400);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: /^Done/ }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "failed", "success"]);
});

test("a lost answer among prints answered together is sent again, and never to the one taken out", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small", "desk-hook-small"]);
  const [first, second] = prints as [(typeof prints)[number], (typeof prints)[number]];
  const sheet = await openRun(page, 3);
  await expect(sheet.getByText("3 of the same")).toBeVisible();
  const firstLost = await loseAnswer(page, `**/api/attempts/${first.attemptId}`, { method: "PATCH", times: 2 });
  const secondLost = await loseAnswer(page, `**/api/attempts/${second.attemptId}`, { method: "PATCH", times: 2 });
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await firstLost.landed(2);
  await secondLost.landed(2);
  // The second went differently: said while its answer is still unheard.
  await sheet.getByRole("button", { name: "Attempt 2" }).click();
  await firstLost.stop();
  await secondLost.stop();
  await expect.poll(() => outcomes(page, prints), { timeout: 30_000 }).toEqual(["success", null, "success"]);
  // And it stays so: no retry brings the answer back to it.
  await page.waitForTimeout(6000);
  expect(await outcomes(page, prints)).toEqual(["success", null, "success"]);
});

test("with no connection, the finish button keeps each print's answer and sends it later", {
  tag: "@phone",
}, async ({ page, context }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 2);
  await expect(sheet.getByText("2 of the same")).toBeVisible();
  await context.setOffline(true);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: /^Finish 2 prints/ }).click();
  await expect(sheet).toBeHidden();
  await context.setOffline(false);
  await expect.poll(() => outcomes(page, prints), { timeout: 30_000 }).toEqual(["success", "success"]);
});

test("an Undo keeps every picture on the step while the first save is still on its way", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 2);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/attempts/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const response = await route.fetch();
    await held;
    await route.fulfill({ response });
  });
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "success"]);
  await sheet.getByRole("button", { name: "Undo" }).click();
  // Looked at once: the save catching up would bring a dropped picture back.
  await page.waitForTimeout(300);
  expect(await sheet.getByRole("button", { name: /^Attempt [12]\b/ }).count()).toBe(2);
  release();
  await expect.poll(() => outcomes(page, prints)).toEqual([null, null]);
});

test("closed with no connection and no finish button, nothing is sent once it is back", {
  tag: "@phone",
}, async ({ page, context }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 2);
  await expect(sheet.getByText("2 of the same")).toBeVisible();
  await context.setOffline(true);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect(sheet.getByRole("button", { name: /^Finish 2 prints/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await context.setOffline(false);
  await page.waitForTimeout(4000);
  expect(await outcomes(page, prints)).toEqual([null, null]);
});

test("offline, an answer already saved is only for reading, as in one print's sheet", {
  tag: "@phone",
}, async ({ page, context }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 2);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "success"]);
  await context.setOffline(true);
  await expect(sheet.getByRole("radio", { name: "Spaghetti" })).toBeDisabled();
  await expect(sheet.getByRole("button", { name: "Undo" })).toBeDisabled();
  await expect(sheet.getByRole("button", { name: "Attempt 1" })).toBeDisabled();
  await expect(sheet.getByText("Read-only while offline")).toBeVisible();
  await expect(sheet.getByRole("button", { name: /^Finish/ })).toHaveCount(0);
  await sheet.getByRole("button", { name: /^Done/ }).click();
  await context.setOffline(false);
  expect(await outcomes(page, prints)).toEqual(["success", "success"]);
});

test("after an Undo, a print the other person then answers leaves the step, and their answer stands", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 3);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "success", "success"]);
  await sheet.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual([null, null, null]);
  await page.request.patch(`/api/attempts/${prints[1]?.attemptId}`, {
    headers: { Origin: origin(page) },
    data: { outcome: "failed" },
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(sheet.getByText("How did these 2 go?")).toBeVisible({ timeout: 20_000 });
  await sheet.getByRole("radio", { name: "Partly" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["partial", "failed", "partial"]);
});

test("a frame read as failed after the step arrived takes that print out before any tap", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 2);
  await expect(sheet.getByText("How did these 2 go?")).toBeVisible();
  // Claude's read lands: the build as the server has it now says the second went wrong.
  await page.route("**/api/items**", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    const response = await route.fetch();
    const json = await response.json();
    for (const item of json.items ?? (json.item ? [json.item] : []))
      for (const attempt of item.attempts)
        if (attempt.id === prints[1]?.attemptId)
          attempt.photoRead = { status: "read", outcome: "failed", reason: null, failureTags: [], successNotes: [] };
    await route.fulfill({ response, json });
  });
  // Something changes on the build, so the app asks for it again.
  await page.request.patch(`/api/items/${prints[0]?.ownId}`, {
    headers: { Origin: origin(page) },
    data: { note: "Read by now" },
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(sheet.getByRole("button", { name: "Attempt 2, on its own" })).toBeVisible({ timeout: 20_000 });
  await expect(sheet.getByText("How did this one go?")).toBeVisible();
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", null]);
});

test("the keyboard answers prints that are the same: 1, then ⌘/Ctrl+Enter", async ({ page, isMobile }) => {
  test.skip(isMobile, "The keyboard is the laptop's.");
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 2);
  await expect(sheet.getByRole("radio", { name: "Worked" })).toBeFocused();
  await page.keyboard.press("1");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  await expect(sheet).toBeHidden();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "success"]);
});

test("prints that merely look alike, and a print picked on its card, keep the sheet of one print", {
  tag: "@phone",
}, async ({ page }) => {
  // The same name, printed from another plate; and a file a version on.
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  await page.request.patch(`/api/attempts/${prints[1]?.attemptId}`, {
    headers: { Origin: origin(page) },
    data: { note: "Printed it slower" },
  });
  const sheet = await openRun(page, 2);
  await expect(sheet.getByRole("textbox", { name: "Note" })).toBeVisible();
  await expect(sheet.getByText("of the same")).toHaveCount(0);
  await expect(sheet.getByText("1 more waiting")).toBeVisible();
});

/** This phone isn't told what changes elsewhere from here on. */
const deaf = (page: Page) =>
  page.route("**/api/changes**", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), changes: [] } });
  });

/** The other person answers, past this phone. */
const elsewhere = async (page: Page, attemptId: string | undefined, data: object) =>
  expect(
    (await page.request.patch(`/api/attempts/${attemptId}`, { headers: { Origin: origin(page) }, data })).ok(),
  ).toBe(true);

test("keys typed in the sheet the build question opens answer nothing on the step behind it", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 2);
  await sheet.getByRole("button", { name: "Which build?" }).click();
  const which = page.getByRole("dialog", { name: "Which build is this?" });
  await which.getByRole("searchbox", { name: "Search builds" }).pressSequentially("planter 2");
  await page.keyboard.press(process.platform === "darwin" ? "Meta+Enter" : "Control+Enter");
  await page.waitForTimeout(1500);
  await expect(which).toBeVisible();
  expect(await outcomes(page, prints)).toEqual([null, null]);
});

test("a print's saver from an earlier step leaves alone what its own sheet keeps on the device", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const second = prints[1]?.attemptId;
  const sheet = await openRun(page, 2);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "success"]);
  await sheet.getByRole("button", { name: "Attempt 2" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", null]);
  await sheet.getByRole("button", { name: /^Next/ }).click();
  const note = sheet.getByRole("textbox", { name: "Note" });
  await expect(note).toBeVisible();
  // The note's save never gets there.
  await page.route(`**/api/attempts/${second}`, (route) =>
    route.request().method() === "PATCH" ? undefined : route.fallback(),
  );
  await note.fill("Stringy at the back");
  await page.waitForTimeout(2000);
  expect(await page.evaluate((id) => localStorage.getItem(`spaghetti:unsent:attempt:${id}`), second)).toContain(
    "Stringy at the back",
  );
});

test("a slow line's late save and take-back leave the answer given on the print's own sheet", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const second = prints[1]?.attemptId;
  const sheet = await openRun(page, 2);
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  let first = true;
  await page.route(`**/api/attempts/${second}`, async (route) => {
    if (route.request().method() !== "PATCH" || !first) return route.fallback();
    first = false;
    await held;
    await route.fallback();
  });
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Attempt 2" }).click();
  await sheet.getByRole("button", { name: /^Next/ }).click();
  await expect(sheet.getByRole("textbox", { name: "Note" })).toBeVisible();
  await page.waitForTimeout(400);
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "failed"]);
  release();
  await page.waitForTimeout(3000);
  expect(await outcomes(page, prints)).toEqual(["success", "failed"]);
});

test("Undo, and taking a print out, leave an answer the other person has changed since", {
  tag: "@phone",
}, async ({ page }) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 3);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "success", "success"]);
  await deaf(page);
  await elsewhere(page, prints[1]?.attemptId, { outcome: "partial" });
  await elsewhere(page, prints[2]?.attemptId, { outcome: "failed" });
  await sheet.getByRole("button", { name: "Attempt 3" }).click();
  await sheet.getByRole("button", { name: "Undo" }).click();
  await page.waitForTimeout(1500);
  expect(await outcomes(page, prints)).toEqual([null, "partial", "failed"]);
});

test("the step's answer only fills what nobody has answered yet, heard of or not", { tag: "@phone" }, async ({
  page,
}) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 2);
  await expect(sheet.getByText("How did these 2 go?")).toBeVisible();
  await deaf(page);
  await elsewhere(page, prints[1]?.attemptId, { outcome: "failed", failureTags: ["warping"] });
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await expect.poll(() => outcomes(page, prints)).toEqual(["success", "failed"]);
  await page.waitForTimeout(1000);
  expect(await outcomes(page, prints)).toEqual(["success", "failed"]);
  // And the step says so once it has heard.
  await expect(sheet.getByText("Answered already")).toBeVisible();
});

test("a print answered elsewhere keeps its place on the step, and the others don't move", { tag: "@phone" }, async ({
  page,
}) => {
  const prints = await offTheBed(page, ["desk-hook-small", "desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 3);
  const third = sheet.getByRole("button", { name: "Attempt 3" });
  await expect(third).toBeVisible();
  await page.waitForTimeout(700);
  const before = await third.boundingBox();
  await elsewhere(page, prints[1]?.attemptId, { outcome: "failed" });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(sheet.getByText("Answered already")).toBeVisible({ timeout: 20_000 });
  await expect(sheet.getByText("How did these 2 go?")).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Attempt 2" })).toBeDisabled();
  expect(await third.boundingBox()).toEqual(before);
});

test("offline, an Undo and a close leave nothing on the device to un-answer the print later", {
  tag: "@phone",
}, async ({ page, context }) => {
  await offTheBed(page, ["desk-hook-small", "desk-hook-small"]);
  const sheet = await openRun(page, 2);
  // The step and its parts are in before the line goes.
  await expect(sheet.getByRole("button", { name: "Which build?" })).toBeVisible();
  await context.setOffline(true);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Undo" }).click();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  const kept = await page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("spaghetti:unsent:attempt:"))
      .map((key) => localStorage.getItem(key)),
  );
  expect(kept).toEqual([]);
});
