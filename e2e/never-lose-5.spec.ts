import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, fifth part: the printer loop's surfaces. A print the bridge made is answered while the bridge (or the
 * other person) keeps writing to the same attempt; what is typed, ticked or picked stays, and a finished answer stays.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

/** A build with a print on the bed, as the bridge files it (no outcome yet). */
async function printing(page: Page) {
  const id = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Printer made", stage: "building" },
  });
  const made = await page.request.post(`/api/items/${id}/attempts`, {
    headers: headers(page),
    data: { id: attemptId, printedAt: Date.now() - 5 * 60_000, settings: { estimatedMinutes: 90 } },
  });
  expect(made.ok()).toBe(true);
  return { id, attemptId };
}

type ServerAttempt = {
  id: string;
  note: string;
  outcome: string | null;
  failureTags: string[];
  successNotes: string[];
  endedAt?: number | null;
};
const attemptOf = async (page: Page, id: string, attemptId: string) =>
  (
    (await (await page.request.get(`/api/items/${id}`)).json()) as { item: { attempts: ServerAttempt[] } }
  ).item.attempts.find((a) => a.id === attemptId) as ServerAttempt;

/** What the bridge says when the print ends, or anyone else changes the attempt from another client. */
const patch = async (page: Page, attemptId: string, data: Record<string, unknown>) => {
  const response = await page.request.patch(`/api/attempts/${attemptId}`, { headers: headers(page), data });
  expect(response.ok(), JSON.stringify(await response.json().catch(() => null))).toBe(true);
};

/** The screen's own refetch that shows what `patch` wrote: the open sheet has been handed the other client's copy. */
const refetchShowing = (page: Page, id: string, attemptId: string, mark: (attempt: ServerAttempt) => boolean) =>
  page.waitForResponse(
    async (response) => {
      if (response.request().method() !== "GET" || !response.url().endsWith(`/api/items/${id}`)) return false;
      const { item } = (await response.json().catch(() => ({}))) as { item?: { attempts: ServerAttempt[] } };
      const attempt = item?.attempts.find((a) => a.id === attemptId);
      return !!attempt && mark(attempt);
    },
    { timeout: 30_000 },
  );

async function openSheet(page: Page, id: string) {
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Printer made");
  await page.getByRole("button", { name: "How did it go?" }).first().click();
  const note = page.getByRole("dialog").getByRole("textbox", { name: "Note" });
  await expect(note).toBeVisible();
  return note;
}

test("a: a note typed and the page reloaded at once is saved", async ({ page }) => {
  const { id, attemptId } = await printing(page);
  const note = await openSheet(page, id);
  await note.fill("Typed then reloaded");
  await page.reload();
  await expect.poll(async () => (await attemptOf(page, id, attemptId)).note).toBe("Typed then reloaded");
});

test("b: a note typed offline is kept, and goes once the connection is back and the page reopened", async ({
  page,
  context,
}) => {
  const { id, attemptId } = await printing(page);
  const note = await openSheet(page, id);
  await context.setOffline(true);
  await note.fill("Typed with no signal");
  await context.setOffline(false);
  // The tab is killed before the retry: a new page reads what was left.
  await page.goto("about:blank");
  await page.goto(`/builds/${id}`);
  await expect
    .poll(async () => (await attemptOf(page, id, attemptId)).note, { timeout: 20_000 })
    .toBe("Typed with no signal");
});

test("b2: a note typed offline survives the tab being killed while still offline", async ({ page, context }) => {
  const { id, attemptId } = await printing(page);
  const note = await openSheet(page, id);
  await context.setOffline(true);
  await note.fill("Typed, then killed offline");
  // Killed before the connection returns, and before the page has been told it is back: nothing could be sent.
  await page.goto("about:blank");
  await context.setOffline(false);
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Printer made");
  await page.getByRole("button", { name: "How did it go?" }).first().click();
  await expect(page.getByRole("dialog").getByRole("textbox", { name: "Note" })).toHaveValue(
    "Typed, then killed offline",
  );
  await expect
    .poll(async () => (await attemptOf(page, id, attemptId)).note, { timeout: 20_000 })
    .toBe("Typed, then killed offline");
});

test("c: a swipe-less close (tab bar / back) right after typing saves the note and the picked tags", async ({
  page,
}) => {
  const { id, attemptId } = await printing(page);
  const note = await openSheet(page, id);
  await page.getByRole("radio", { name: /Spaghetti/ }).click();
  await note.fill("Closed by navigating");
  await page.goto("/ideas");
  await expect.poll(async () => (await attemptOf(page, id, attemptId)).note).toBe("Closed by navigating");
  expect((await attemptOf(page, id, attemptId)).outcome).toBe("failed");
});

test("d: the first save answering after the second doesn't bring back the older note", async ({ page }) => {
  const { id, attemptId } = await printing(page);
  const note = await openSheet(page, id);
  let first = true;
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/api/attempts/${attemptId}`, async (route) => {
    if (route.request().method() !== "PATCH") return route.continue();
    if (first) {
      first = false;
      const response = await route.fetch();
      await gate;
      return route.fulfill({ response });
    }
    return route.continue();
  });
  await note.fill("First words");
  await expect.poll(() => !first).toBe(true);
  await note.fill("First words and the second");
  release();
  await expect.poll(async () => (await attemptOf(page, id, attemptId)).note).toBe("First words and the second");
  await expect(note).toHaveValue("First words and the second");
  await page.reload();
  await expect(await openSheetAgain(page)).toHaveValue("First words and the second");
});

async function openSheetAgain(page: Page) {
  await page
    .getByRole("button", { name: /Attempt 1|How did it go/ })
    .first()
    .click();
  const note = page.getByRole("dialog").getByRole("textbox", { name: "Note" });
  await expect(note).toBeVisible();
  return note;
}

test("e1: the bridge ending the print while a note is typed doesn't replace the note or the picked tags", async ({
  page,
}) => {
  const { id, attemptId } = await printing(page);
  const note = await openSheet(page, id);
  await note.fill("Words typed before the print ended");
  const refetched = refetchShowing(page, id, attemptId, (a) => !!a.endedAt);
  await patch(page, attemptId, { endedAt: Date.now(), suggestedFailureTag: "stringing" });
  await refetched;
  await expect(note).toHaveValue("Words typed before the print ended");
  await expect.poll(async () => (await attemptOf(page, id, attemptId)).note).toBe("Words typed before the print ended");
});

test("e2: a finished answer doesn't flip back when the bridge reports the end afterwards", async ({ page }) => {
  const { id, attemptId } = await printing(page);
  await openSheet(page, id);
  await page.getByRole("radio", { name: /Partly/ }).click();
  await expect.poll(async () => (await attemptOf(page, id, attemptId)).outcome).toBe("partial");
  const refetched = refetchShowing(page, id, attemptId, (a) => !!a.endedAt);
  await patch(page, attemptId, { endedAt: Date.now(), suggestedFailureTag: "stringing" });
  await refetched;
  await expect(page.getByRole("radio", { name: /Partly/ })).toBeChecked();
  expect((await attemptOf(page, id, attemptId)).outcome).toBe("partial");
});

test("e3: the other person answering while a note is typed: the note stays, their answer arrives", async ({ page }) => {
  const { id, attemptId } = await printing(page);
  const note = await openSheet(page, id);
  await note.fill("My note");
  await expect.poll(async () => (await attemptOf(page, id, attemptId)).note).toBe("My note");
  await note.fill("My note, still typing");
  const refetched = refetchShowing(page, id, attemptId, (a) => a.successNotes.length > 0);
  await patch(page, attemptId, { outcome: "success", successNotes: ["clean"] });
  await refetched;
  await expect(note).toHaveValue("My note, still typing");
  await expect.poll(async () => (await attemptOf(page, id, attemptId)).note).toBe("My note, still typing");
  expect((await attemptOf(page, id, attemptId)).outcome).toBe("success");
});
