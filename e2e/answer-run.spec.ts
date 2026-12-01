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
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await expect(sheet).toBeVisible();
  return sheet;
}

test("answering from Today's bed card opens the sheet over Today", async ({ page, isMobile }) => {
  test.skip(isMobile, "Today is the laptop's; the phone's bed is in the Journal.");
  const [first] = await three(page);
  await page.goto("/today");
  const card = page.getByRole("region", { name: "On the bed" }).getByRole("article").filter({ hasText: "Run one" });
  await card.getByRole("radio", { name: "Partly" }).click();
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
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
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("Run three", { exact: false })).toBeVisible();
  await expect(sheet.getByText(/more waiting/)).toHaveCount(0);
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  // One small moment after the last, and nowhere else was gone to.
  await expect(page.getByText("All plated")).toBeVisible();
  await expect(page).toHaveURL(/\/printer$/);
  await expect.poll(() => outcomeOf(page, first.id, first.attempt)).toBe("success");
  await expect.poll(() => outcomeOf(page, second.id, second.attempt)).toBe("partial");
  await expect.poll(() => outcomeOf(page, third.id, third.attempt)).toBe("failed");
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
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await expect(sheet.getByText("1 more waiting")).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/builds/${id}`));
  await sheet.getByRole("radio", { name: "Worked" }).click();
  await sheet.getByRole("button", { name: "Next" }).click();
  await expect(sheet.getByText("Another", { exact: false })).toBeVisible();
});
