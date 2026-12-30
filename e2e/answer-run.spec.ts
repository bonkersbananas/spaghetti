import { expect, type Page, test } from "@playwright/test";
import { loseAnswer } from "./fixtures/answer-lost";
import { clearIdeas, signIn } from "./helpers";

/**
 * Answering "How did it go?" where you are, and a run of prints in a row (decision 0086): the sheet opens over the
 * screen the bed card is on, and Done moves on to the next print waiting for its answer.
 */
const MINUTE = 60_000;
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });
const mod = process.platform === "darwin" ? "Meta" : "Control";

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

/** A build with one print that came off the bed `ago` ms ago (they come off in the order the names are made). */
async function offTheBed(page: Page, title: string, ago: number) {
  const id = crypto.randomUUID();
  const attempt = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title, stage: "building" } });
  const made = await page.request.post(`/api/items/${id}/attempts`, {
    headers: headers(page),
    data: { id: attempt, outcome: null, printedAt: Date.now() - ago - 60 * MINUTE },
  });
  expect(made.ok()).toBe(true);
  await page.request.patch(`/api/attempts/${attempt}`, {
    headers: headers(page),
    data: { endedAt: Date.now() - ago },
  });
  return { id, attempt };
}

const outcomeOf = async (page: Page, id: string, attempt: string) =>
  (await (await page.request.get(`/api/items/${id}`)).json()).item.attempts.find(
    (a: { id: string }) => a.id === attempt,
  ).outcome;

/** Three prints off the bed: the oldest first in the run. */
async function three(page: Page) {
  const first = await offTheBed(page, "Run one", 90 * MINUTE);
  const second = await offTheBed(page, "Run two", 60 * MINUTE);
  const third = await offTheBed(page, "Run three", 30 * MINUTE);
  return [first, second, third] as const;
}

async function openRun(page: Page) {
  await page.goto("/printer");
  await page.getByRole("button", { name: "3 to answer" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet).toBeVisible();
  return sheet;
}

test("answering from Today's bed card opens the sheet over Today", async ({ page, isMobile }) => {
  test.skip(isMobile, "Today is the laptop's; the phone's bed is in the Journal.");
  const [first] = await three(page);
  await page.goto("/today");
  const card = page
    .getByRole("region", { name: /^(On the bed|Prints to answer)/ })
    .getByRole("article")
    .filter({ hasText: "Run one" });
  await card.getByRole("radio", { name: "Partly" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("radio", { name: "Partly" })).toBeChecked();
  await expect(page).toHaveURL(/\/today$/);
  await expect.poll(() => outcomeOf(page, first.id, first.attempt)).toBe("partial");
});

test("the Printer page's 'N to answer' opens the sheet in place, and Done walks the run", async ({ page }) => {
  const [first, second, third] = await three(page);
  const sheet = await openRun(page);
  await expect(page).toHaveURL(/\/printer$/);
  // The print that came off first leads; the others are said quietly.
  await expect(sheet.getByText("Run one", { exact: false })).toBeVisible();
  await expect(sheet.getByText("2 more waiting")).toBeVisible();
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("Run two", { exact: false })).toBeVisible();
  await expect(sheet.getByText("1 more waiting")).toBeVisible();
  await sheet.getByRole("radio", { name: "Partly" }).click();
  // A press right after a step is ignored (one press never answers two prints).
  await page.waitForTimeout(350);
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("Run three", { exact: false })).toBeVisible();
  await expect(sheet.getByText(/more waiting/)).toHaveCount(0);
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await page.waitForTimeout(350);
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // One small moment after the last, and nowhere else was gone to.
  await expect(page.getByText("All answered")).toBeVisible();
  await expect(page).toHaveURL(/\/printer$/);
  await expect.poll(() => outcomeOf(page, first.id, first.attempt)).toBe("success");
  await expect.poll(() => outcomeOf(page, second.id, second.attempt)).toBe("partial");
  await expect.poll(() => outcomeOf(page, third.id, third.attempt)).toBe("failed");
});

test("the next print of a run opens at its top, however far down the last one was read @phone", async ({ page }) => {
  await three(page);
  // Short enough that a print not yet answered overflows the sheet too: one that fits can't show where it opens.
  await page.setViewportSize({ width: page.viewportSize()?.width ?? 390, height: 420 });
  const sheet = await openRun(page);
  // What scrolls is the sheet's body, around the outcomes: it stays from one print to the next.
  const scrolled = () =>
    sheet.getByRole("radio", { name: "Worked" }).evaluate((radio) => {
      let body = radio.parentElement;
      while (body && !/auto|scroll/.test(getComputedStyle(body).overflowY)) body = body.parentElement;
      return body?.scrollTop;
    });
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await sheet.getByRole("radio", { name: "Worked" }).evaluate((radio) => {
    let body = radio.parentElement;
    while (body && !/auto|scroll/.test(getComputedStyle(body).overflowY)) body = body.parentElement;
    body?.scrollTo({ top: body.scrollHeight });
  });
  expect(await scrolled()).toBeGreaterThan(0);
  await page.waitForTimeout(350);
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("Run two", { exact: false })).toBeVisible();
  await expect(sheet.getByText("1 more waiting")).toBeVisible();
  await expect.poll(scrolled).toBe(0);
});

test("the keyboard does the whole run: ⌘/Ctrl+Enter finishes one and moves on, Escape closes", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The keyboard is the laptop's.");
  const [first, second, third] = await three(page);
  const sheet = await openRun(page);
  // Each print takes the focus as it arrives, so the keys work without a tap.
  await expect(sheet.getByRole("radio", { name: "Worked" })).toBeFocused();
  await page.keyboard.press("1");
  await expect(sheet.getByRole("radio", { name: "Worked" })).toBeChecked();
  await page.keyboard.press(`${mod}+Enter`);
  await expect(sheet.getByText("Run two", { exact: false })).toBeVisible();
  // The new print's fields, not the one leaving (which was Worked): nothing is checked yet, and the focus is on its group.
  await expect(sheet.getByRole("radio", { name: "Worked" })).toHaveAttribute("aria-checked", "false");
  await expect(sheet.getByRole("radio", { name: "Worked" })).toBeFocused();
  await page.keyboard.press("2");
  await expect(sheet.getByRole("radio", { name: "Partly" })).toBeChecked();
  await page.waitForTimeout(350);
  await page.keyboard.press(`${mod}+Enter`);
  await expect(sheet.getByText("Run three", { exact: false })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => outcomeOf(page, first.id, first.attempt)).toBe("success");
  await expect.poll(() => outcomeOf(page, second.id, second.attempt)).toBe("partial");
  expect(await outcomeOf(page, third.id, third.attempt)).toBeNull();
});

test("a skipped print stays waiting, and closing mid-run loses nothing", async ({ page }) => {
  const [first, second, third] = await three(page);
  const sheet = await openRun(page);
  // Nothing picked: the button says it leaves this one waiting.
  await sheet.getByRole("button", { name: "Skip" }).click();
  await expect(sheet.getByText("Run two", { exact: false })).toBeVisible();
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("textbox", { name: "Note" }).fill("Clean first layer");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => outcomeOf(page, second.id, second.attempt)).toBe("success");
  const note = async () =>
    (await (await page.request.get(`/api/items/${second.id}`)).json()).item.attempts.find(
      (a: { id: string }) => a.id === second.attempt,
    ).note;
  await expect.poll(note).toContain("Clean first layer");
  expect(await outcomeOf(page, first.id, first.attempt)).toBeNull();
  expect(await outcomeOf(page, third.id, third.attempt)).toBeNull();
  // Back again: two are still waiting.
  await expect(page.getByRole("button", { name: "2 to answer" })).toBeVisible();
});

test("a lost answer mid-run is retried, and the run goes on", async ({ page }) => {
  const [first, second] = await three(page);
  const sheet = await openRun(page);
  const lost = await loseAnswer(page, `**/api/attempts/${first.attempt}`, { method: "PATCH", times: 1 });
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await lost.landed();
  // The run is not held up by it: the answer is asked again behind the sheet.
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("Run two", { exact: false })).toBeVisible();
  await lost.stop();
  await expect.poll(() => outcomeOf(page, first.id, first.attempt), { timeout: 20_000 }).toBe("success");
  expect(await outcomeOf(page, second.id, second.attempt)).toBeNull();
});

test("phones: the build page's 'How did it go?' bar opens the same sheet", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "The action bar is the phone's.");
  const id = crypto.randomUUID();
  const attempt = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Bar print", stage: "building" },
  });
  await page.request.post(`/api/items/${id}/attempts`, {
    headers: headers(page),
    data: { id: attempt, outcome: null, printedAt: Date.now() - 10 * MINUTE },
  });
  await offTheBed(page, "Another", 20 * MINUTE);
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "How did it go?" }).last().click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByText("1 more waiting")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/builds/${id}`));
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("Another", { exact: false })).toBeVisible();
});

test("away from its build's page the sheet leads with the build's name and its picture, and keeps when it came off", async ({
  page,
}) => {
  await three(page);
  const sheet = await openRun(page);
  await expect(sheet.getByRole("heading", { name: "Run one" })).toBeVisible();
  await expect(sheet.getByText(/^Attempt 1 · off the bed at/)).toBeVisible();
  await sheet.getByRole("radio", { name: "Worked" }).click();
  // Still said after the answer.
  await expect(sheet.getByText(/^Attempt 1 · off the bed at/)).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Next" })).toBeVisible();
});

test("nothing answered says 'Skip for now'; a run with a skip in it ends with a plain line, not 'All answered'", async ({
  page,
}) => {
  await three(page);
  const sheet = await openRun(page);
  await expect(sheet.getByRole("button", { name: /^Skip for now/ })).toBeVisible();
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();
  await page.waitForTimeout(400);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();
  await page.waitForTimeout(400);
  // The last: nothing answered, the button is "Done" (nothing comes after it), and the third waits.
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText("2 answers in · the rest are still waiting")).toBeVisible();
  await expect(page.getByText("All answered")).toHaveCount(0);
  // Nor the pot: a print still waits.
  await page.waitForTimeout(500);
  await expect(page.locator("[data-moment]")).toHaveCount(0);
});

test("a second tap on Next right after a step does not skip the next print", async ({ page }) => {
  await three(page);
  const sheet = await openRun(page);
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Next" }).dblclick();
  await expect(sheet.getByText("Run two", { exact: false })).toBeVisible();
  await page.waitForTimeout(600);
  await expect(sheet.getByText("2 more waiting").or(sheet.getByText("1 more waiting"))).toBeVisible();
  await expect(sheet.getByRole("heading", { name: "Run two" })).toBeVisible();
});

test("a held ⌘/Ctrl+Enter answers one print, not two", async ({ page, isMobile }) => {
  test.skip(isMobile, "The keyboard is the laptop's.");
  await three(page);
  const sheet = await openRun(page);
  await expect(sheet.getByRole("radio", { name: "Worked" })).toBeFocused();
  await page.keyboard.press("1");
  await page.keyboard.down(mod);
  await page.keyboard.down("Enter");
  for (let i = 0; i < 4; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.keyboard.up(mod);
  await expect(sheet.getByRole("heading", { name: "Run two" })).toBeVisible();
  await page.waitForTimeout(600);
  await expect(sheet.getByRole("heading", { name: "Run two" })).toBeVisible();
});

test("a print deleted from elsewhere mid-run: the run goes on, and when it comes back nothing reopens", async ({
  page,
}) => {
  const [first, second] = await three(page);
  const sheet = await openRun(page);
  await expect(sheet.getByRole("heading", { name: "Run one" })).toBeVisible();
  await page.request.delete(`/api/attempts/${first.attempt}`, { headers: headers(page) });
  // The change comes through the app's feed or its next refresh: the sheet moves on to the next print waiting.
  await expect(sheet.getByRole("heading", { name: "Run two" })).toBeVisible({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.request.post(`/api/attempts/${first.attempt}/restore`, { headers: headers(page) });
  await page.waitForTimeout(3000);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(second.attempt).toBeTruthy();
});

test("a single print answered leaves the pot steaming for a second; a tap lets it go", async ({ page }) => {
  const one = await offTheBed(page, "Lone print", 30 * MINUTE);
  await page.goto("/printer");
  // Answering it does, and nothing waits behind it: the page below stays usable and the moment goes by itself.
  await page.getByRole("button", { name: "1 to answer" }).click();
  await page.getByRole("dialog").getByRole("radio", { name: "Worked" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await expect(page.locator("[data-moment]")).toContainText("All answered");
  await expect.poll(() => outcomeOf(page, one.id, one.attempt)).toBe("success");
  await expect(page.locator("[data-moment]")).toHaveCount(0, { timeout: 4000 });
  // And a press lets it go at once.
  const two = await offTheBed(page, "Second lone print", 20 * MINUTE);
  await page.reload();
  await page.getByRole("button", { name: "1 to answer" }).click();
  await page.getByRole("dialog").getByRole("radio", { name: "Partly" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  await expect(page.locator("[data-moment]")).toBeVisible();
  await page.mouse.click(5, 300);
  await expect(page.locator("[data-moment]")).toHaveCount(0, { timeout: 1000 });
  await expect.poll(() => outcomeOf(page, two.id, two.attempt)).toBe("partial");
});
