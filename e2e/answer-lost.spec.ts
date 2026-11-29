import { expect, type Page, test } from "@playwright/test";
import { loseAnswer } from "./fixtures/answer-lost";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case: a send that reached the server while its answer never came back (the page
 * closed on a keepalive request, the Wi-Fi dropped the answer). A resend must be the same request: no duplicate, and
 * it must not put back the old value over what the other device changed since. The screen must not go back to the
 * old value, and the next edit must not be refused. These cover the fields that autosave.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

async function makeItem(page: Page, title: string, stage?: "building") {
  const id = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title, note: "", ...(stage ? { stage } : {}) },
  });
  expect(made.ok()).toBe(true);
  return id;
}
type ServerAttempt = { id: string; note: string };
const serverItem = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`/api/items/${id}`)).json()) as {
      item: { title: string | null; note: string; attempts: ServerAttempt[] };
    }
  ).item;
/** The other person's edit, from their own device. */
const theirEdit = async (page: Page, path: string, data: Record<string, unknown>) => {
  const response = await page.request.patch(`/api/${path}`, { headers: headers(page), data });
  expect(response.ok()).toBe(true);
};

test.describe("a title", () => {
  test("lost answer, then the page carries on: the next edit saves", async ({ page }) => {
    const id = await makeItem(page, "Start");
    await page.goto(`/ideas/${id}`);
    const title = page.getByRole("textbox", { name: "Title" });
    await expect(title).toHaveValue("Start");
    const lost = await loseAnswer(page, `**/api/items/${id}`, { method: "PATCH", times: 1 });
    await title.fill("Mine");
    await lost.landed();
    await expect.poll(async () => (await serverItem(page, id)).title).toBe("Mine");
    await title.fill("Mine again");
    await expect.poll(async () => (await serverItem(page, id)).title, { timeout: 15_000 }).toBe("Mine again");
    await expect(title).toHaveValue("Mine again");
    await page.reload();
    await expect(title).toHaveValue("Mine again");
  });

  test("lost answer, then a reload: it shows what was saved", async ({ page }) => {
    const id = await makeItem(page, "Start");
    await page.goto(`/ideas/${id}`);
    const title = page.getByRole("textbox", { name: "Title" });
    await expect(title).toHaveValue("Start");
    const lost = await loseAnswer(page, `**/api/items/${id}`, { method: "PATCH" });
    await title.fill("Mine");
    await lost.landed();
    await lost.stop();
    await page.reload();
    await expect(title).toHaveValue("Mine");
    await page.waitForTimeout(2000);
    expect((await serverItem(page, id)).title).toBe("Mine");
  });

  test("lost answers, then the other device renames it: the retries don't put the old title back", async ({
    page,
  }) => {
    const id = await makeItem(page, "Start");
    await page.goto(`/ideas/${id}`);
    const title = page.getByRole("textbox", { name: "Title" });
    await expect(title).toHaveValue("Start");
    // The connection breaks for a while: every send lands, no answer comes back.
    const lost = await loseAnswer(page, `**/api/items/${id}`, { method: "PATCH" });
    await title.fill("Mine");
    await lost.landed();
    await theirEdit(page, `items/${id}`, { title: "Theirs" });
    // The autosave's next retry (2 s after the first failure) goes through now.
    const retried = page.waitForResponse(
      (response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/items/${id}`),
      { timeout: 15_000 },
    );
    await lost.stop();
    await retried;
    expect((await serverItem(page, id)).title).toBe("Theirs");
    // The field takes the newer title.
    await expect(title).toHaveValue("Theirs", { timeout: 15_000 });
  });

  test("lost answer, the other device renames it, then a reload: the kept words don't undo theirs", async ({
    page,
  }) => {
    const id = await makeItem(page, "Start");
    await page.goto(`/ideas/${id}`);
    const title = page.getByRole("textbox", { name: "Title" });
    await expect(title).toHaveValue("Start");
    const lost = await loseAnswer(page, `**/api/items/${id}`, { method: "PATCH" });
    await title.fill("Mine");
    await lost.landed();
    await theirEdit(page, `items/${id}`, { title: "Theirs" });
    // The page dies before any answer came: the words it kept on the device are sent at the next visit.
    await page.goto("about:blank");
    await lost.stop();
    await page.goto(`/ideas/${id}`);
    await expect(title).toHaveValue("Theirs", { timeout: 15_000 });
    await page.waitForTimeout(1500);
    expect((await serverItem(page, id)).title).toBe("Theirs");
    // And the next edit is the person's own, saved.
    await title.fill("Mine after all");
    await expect.poll(async () => (await serverItem(page, id)).title).toBe("Mine after all");
  });
});

test.describe("an attempt's note (How did it go?)", () => {
  async function attemptSheet(page: Page) {
    const id = await makeItem(page, "Answer lost", "building");
    const attemptId = crypto.randomUUID();
    const made = await page.request.post(`/api/items/${id}/attempts`, {
      headers: headers(page),
      data: { id: attemptId, printedAt: Date.now() - 5 * 60_000 },
    });
    expect(made.ok()).toBe(true);
    await page.goto(`/builds/${id}`);
    await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Answer lost");
    await page.getByRole("button", { name: "How did it go?" }).first().click();
    const note = page.getByRole("dialog").getByRole("textbox", { name: "Note" });
    await expect(note).toBeVisible();
    const noteOf = async () => (await serverItem(page, id)).attempts.find((a) => a.id === attemptId)?.note;
    return { id, attemptId, note, noteOf };
  }

  test("lost answer, then the next edit saves", async ({ page }) => {
    const { attemptId, note, noteOf } = await attemptSheet(page);
    const lost = await loseAnswer(page, `**/api/attempts/${attemptId}`, { method: "PATCH", times: 1 });
    await note.fill("Stringing on the hook");
    await lost.landed();
    await note.fill("Stringing on the hook, dried it");
    await expect.poll(noteOf, { timeout: 15_000 }).toBe("Stringing on the hook, dried it");
    await expect(note).toHaveValue("Stringing on the hook, dried it");
  });

  test("lost answers, then the other device changes the note: the retries don't put the old one back", async ({
    page,
  }) => {
    const { attemptId, note, noteOf } = await attemptSheet(page);
    const lost = await loseAnswer(page, `**/api/attempts/${attemptId}`, { method: "PATCH" });
    await note.fill("Mine");
    await lost.landed();
    await theirEdit(page, `attempts/${attemptId}`, { note: "Theirs, later" });
    const retried = page.waitForResponse(
      (response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/attempts/${attemptId}`),
      { timeout: 15_000 },
    );
    await lost.stop();
    await retried;
    expect(await noteOf()).toBe("Theirs, later");
    await expect(note).toHaveValue("Theirs, later", { timeout: 15_000 });
  });
});
