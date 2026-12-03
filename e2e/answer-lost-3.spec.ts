import { expect, type Page, test } from "@playwright/test";
import { loseAnswer } from "./fixtures/answer-lost";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case for the outbox (captures and photos): a send that landed while its answer was
 * lost is sent again by the outbox's retry. Meanwhile the other device may have changed the same thing; the retry
 * must not undo that.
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

type ServerItem = { id: string; title: string | null; note: string; stage: string; photos: Array<{ id: string }> };
const ideas = async (page: Page) =>
  ((await (await page.request.get("/api/items?stage=idea,building")).json()) as { items: ServerItem[] }).items;
const itemOf = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: ServerItem }).item;

/** Photos still waiting in the outbox (IndexedDB "spaghetti", store "outbox"), on this device. */
const waitingPhotos = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open("spaghetti");
        open.onerror = () => resolve(-1);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("outbox")) return resolve(0);
          const all = db.transaction("outbox").objectStore("outbox").getAll();
          all.onsuccess = () =>
            resolve(
              (all.result as Array<{ photos?: unknown[] }>).reduce(
                (sum, entry) => sum + (entry.photos?.length ?? 0),
                0,
              ),
            );
        };
      }),
  );

async function capture(page: Page, note: string, photo?: string) {
  await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet).toBeVisible();
  if (photo) {
    await page.getByTestId("photo-input").setInputFiles(photo);
    await expect(sheet.getByRole("img")).toHaveCount(1);
  }
  await sheet.getByRole("textbox", { name: "Note" }).fill(note);
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
}

test("a capture whose answer was lost doesn't undo what the other device changed before its retry", async ({
  page,
}) => {
  const lost = await loseAnswer(page, "**/api/items", { method: "POST" });
  await capture(page, "Cable clips for the desk");
  await lost.landed();
  const [made] = await ideas(page);
  expect(made).toBeDefined();
  const id = (made as ServerItem).id;
  // The other person names it and starts it as a build, while this phone hears nothing back.
  const theirs = await page.request.patch(`/api/items/${id}`, {
    headers: headers(page),
    data: { title: "Desk clips", stage: "building" },
  });
  expect(theirs.ok()).toBe(true);
  const retried = page.waitForResponse(
    (response) => response.request().method() === "POST" && response.url().endsWith("/api/items"),
    { timeout: 20_000 },
  );
  await lost.stop();
  await retried;
  await page.waitForTimeout(1500);
  const item = await itemOf(page, id);
  expect(item.title).toBe("Desk clips");
  expect(item.stage).toBe("building");
  expect(item.note).toBe("Cable clips for the desk");
  expect(await ideas(page)).toHaveLength(1);
});

test("a photo whose upload answer was lost isn't brought back by its retry after the other device deleted it", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Photo kept once", note: "" } });
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Photo kept once");
  const lost = await loseAnswer(page, `**/api/items/${id}/photos/*`, { method: "PUT" });
  await page.getByTestId("photo-input").first().setInputFiles("e2e/fixtures/tugboat.jpg");
  await lost.landed();
  const [photo] = (await itemOf(page, id)).photos;
  expect(photo).toBeDefined();
  // The other person deletes it before this phone's retry.
  const deleted = await page.request.delete(`/api/photos/${(photo as { id: string }).id}`, { headers: headers(page) });
  expect(deleted.ok()).toBe(true);
  const retried = page.waitForResponse(
    (response) => response.request().method() === "PUT" && response.url().includes(`/api/items/${id}/photos/`),
    { timeout: 20_000 },
  );
  await lost.stop();
  const answer = await retried;
  // The same upload, built again: answered from memory (a new form's boundary doesn't make it another request).
  expect(answer.status()).toBeLessThan(300);
  expect(answer.headers()["idempotent-replayed"]).toBe("true");
  await page.waitForTimeout(1000);
  expect((await itemOf(page, id)).photos).toHaveLength(0);
  await expect.poll(() => waitingPhotos(page)).toBe(0);
});

test("a photo refused as a reused key doesn't hold up what is queued behind it", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Stuck photo", note: "" } });
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Stuck photo");
  // As an older server answered a photo whose form came out with other bytes: the key is known, the body isn't.
  let refused = 0;
  await page.route(`**/api/items/${id}/photos/*`, async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    refused += 1;
    await route.fulfill({
      status: 422,
      json: { error: { code: "key_reused", message: "That Idempotency-Key was used for another request." } },
    });
  });
  await page.getByTestId("photo-input").first().setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect.poll(() => refused).toBeGreaterThan(0);
  // A capture made after it reaches the server, and the photo isn't tried for ever.
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  await capture(page, "Queued behind a stuck photo");
  await expect
    .poll(async () => (await ideas(page)).some((item) => item.note === "Queued behind a stuck photo"), {
      timeout: 20_000,
    })
    .toBe(true);
  expect(refused).toBe(1);
});

test("a title typed while a capture's answer was lost reaches the server after the retry", async ({ page }) => {
  const lost = await loseAnswer(page, "**/api/items", { method: "POST" });
  await capture(page, "Spool holder for the shelf");
  await lost.landed();
  const [made] = await ideas(page);
  const id = (made as ServerItem).id;
  // Still waiting in the outbox here: the title goes into it.
  await page.goto(`/ideas/${id}`);
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toBeVisible();
  await title.fill("Shelf spool holder");
  await page.waitForTimeout(1000);
  await lost.stop();
  await expect.poll(async () => (await itemOf(page, id)).title, { timeout: 30_000 }).toBe("Shelf spool holder");
  expect((await itemOf(page, id)).note).toBe("Spool holder for the shelf");
});

test("a note changed on an attempt while its create's answer was lost reaches the server after the retry", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Attempt kept", note: "", stage: "building" },
  });
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Attempt kept");
  const lost = await loseAnswer(page, `**/api/items/${id}/attempts`, { method: "POST" });
  await page.keyboard.press("a");
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await sheet.getByRole("textbox", { name: "Note" }).fill("Let go at 40%");
  await sheet.getByRole("button", { name: "Log attempt" }).click();
  await expect(sheet).toBeHidden();
  await lost.landed();
  const attempts = async () =>
    ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: { attempts: Array<{ note: string }> } })
      .item.attempts;
  expect(await attempts()).toHaveLength(1);
  // The lost answers count as no connection for a moment, when nothing can be edited: the probe finds it back.
  await page
    .waitForResponse((response) => response.url().endsWith("/api/health") && response.ok(), { timeout: 12_000 })
    .catch(() => undefined);
  // Still waiting in the outbox on this device: the change goes into it.
  await page.getByRole("button", { name: /^Attempt 1: .*Open/ }).click();
  const again = page.getByRole("dialog", { name: "Attempt 1" });
  await again.getByRole("textbox", { name: "Note" }).fill("Let go at 40%, the bed was cold");
  await page.waitForTimeout(1200);
  // Closed, and the page gone to another screen: only the outbox sends it now.
  await page.keyboard.press("Escape");
  await expect(again).toBeHidden();
  await page.getByRole("link", { name: "Ideas" }).first().click();
  await lost.stop();
  await expect
    .poll(async () => (await attempts())[0]?.note, { timeout: 30_000 })
    .toBe("Let go at 40%, the bed was cold");
  expect(await attempts()).toHaveLength(1);
});

test("words typed on a pending attempt, with its page gone before the connection was back, go up when it is, not half a minute later", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Words left behind", note: "", stage: "building" },
  });
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Words left behind");
  const lost = await loseAnswer(page, `**/api/items/${id}/attempts`, { method: "POST" });
  // No probe is answered: the app stays without a connection until a send gets through (as with a probe that comes
  // late, which is what made this flaky).
  await page.route("**/api/health", (route) => route.abort("connectionreset"));
  await page.keyboard.press("a");
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await sheet.getByRole("textbox", { name: "Note" }).fill("Let go at 40%");
  await sheet.getByRole("button", { name: "Log attempt" }).click();
  await expect(sheet).toBeHidden();
  await lost.landed();
  await page.getByRole("button", { name: /^Attempt 1: .*Open/ }).click();
  const again = page.getByRole("dialog", { name: "Attempt 1" });
  await again.getByRole("textbox", { name: "Note" }).fill("Let go at 40%, the bed was cold");
  await page.waitForTimeout(1200);
  await page.keyboard.press("Escape");
  await expect(again).toBeHidden();
  await page.getByRole("link", { name: "Ideas" }).first().click();
  await lost.stop();
  const note = async () =>
    (
      (await (await page.request.get(`/api/items/${id}`)).json()) as { item: { attempts: Array<{ note: string }> } }
    ).item.attempts[0]?.note;
  // The create's retry finds the connection again; the words are sent then, not after the longest wait (30 s).
  await expect.poll(note, { timeout: 15_000 }).toBe("Let go at 40%, the bed was cold");
});
