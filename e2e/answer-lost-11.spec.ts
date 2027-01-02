import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case for an attempt whose build is deleted: the attempt's first send lands and its
 * answer is lost. A retry for a build that is gone is refused (409 "deleted"), nothing waiting behind it is shown as
 * saved, and what waits is dropped after one more try. An Undo of the build's delete, pressed in time, sends it all again.
 */
const headers = (page: Page) => ({ Origin: new URL(page.url()).origin });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

type ServerItem = {
  attempts: Array<{ id: string; outcome: string | null }>;
  photos: Array<{ id: string; attemptId: string | null }>;
};
const getItem = (page: Page, id: string) => page.request.get(`/api/items/${id}`);
const itemOf = async (page: Page, id: string) =>
  ((await (await getItem(page, id)).json()) as { item: ServerItem }).item;

const waiting = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ attempts: number; photos: number }>((resolve) => {
        const open = indexedDB.open("spaghetti");
        open.onsuccess = () => {
          const all = open.result.transaction("outbox").objectStore("outbox").getAll();
          all.onsuccess = () => {
            const entries = all.result as Array<{ attempts?: unknown[]; photos: unknown[] }>;
            resolve({
              attempts: entries.reduce((sum, entry) => sum + (entry.attempts?.length ?? 0), 0),
              photos: entries.reduce((sum, entry) => sum + entry.photos.length, 0),
            });
          };
        };
        open.onerror = () => resolve({ attempts: -1, photos: -1 });
      }),
  );

async function build(page: Page) {
  const id = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Towel hook", stage: "building" },
  });
  expect(made.ok()).toBe(true);
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Towel hook");
  return id;
}

/** Logs an attempt with a photo: the first send lands and its answer is lost; `onLanded` runs, then the next send is `later`. */
async function logAttempt(
  page: Page,
  id: string,
  onLanded: () => Promise<unknown>,
  later: (route: import("@playwright/test").Route) => Promise<unknown>,
) {
  let sends = 0;
  let attemptId = "";
  await page.route(`**/api/items/${id}/attempts`, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    sends += 1;
    // The first send and api()'s own resend under the same key are lost; the next one is the outbox's.
    if (sends <= 2) {
      if (sends === 1) {
        attemptId = (route.request().postDataJSON() as { id: string }).id;
        await route.fetch();
        await onLanded();
      }
      return route.abort("connectionreset");
    }
    return later(route);
  });
  await page.keyboard.press("a");
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await sheet.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img", { name: "Attempt photo 1" })).toBeVisible();
  await sheet.getByRole("button", { name: "Log attempt" }).click();
  await expect(sheet).toBeHidden();
  await expect.poll(() => sends, { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  return () => attemptId;
}

test("a retried attempt whose build the other phone deleted is refused, tried again after two minutes, and then dropped with its photo and a word", async ({
  page,
}) => {
  await page.clock.install();
  const id = await build(page);
  let refused = 0;
  const attemptId = await logAttempt(
    page,
    id,
    async () => {
      const gone = await page.request.delete(`/api/items/${id}`, { headers: headers(page) });
      expect(gone.ok()).toBe(true);
    },
    async (route) => {
      const response = await route.fetch();
      if (response.status() === 409) refused += 1;
      await route.fulfill({ response });
    },
  );
  await expect.poll(() => refused, { timeout: 30_000 }).toBe(1);
  expect(attemptId()).not.toBe("");
  // Held: the other person may bring the build back with Undo.
  await expect.poll(() => waiting(page), { timeout: 10_000 }).toEqual({ attempts: 1, photos: 1 });
  await page.clock.fastForward("02:05");
  await expect.poll(() => refused, { timeout: 15_000 }).toBe(2);
  await expect(page.getByText("Couldn't add that to Towel hook")).toBeVisible();
  // Nothing waits any more, and the server has neither the build nor a photo of it.
  await expect.poll(() => waiting(page), { timeout: 10_000 }).toEqual({ attempts: 0, photos: 0 });
  expect((await getItem(page, id)).status()).toBe(404);
});

test("a retried attempt refused because its build was deleted here is sent again, with its photo, after Undo", async ({
  page,
}) => {
  const id = await build(page);
  // The outbox's retry is held until the build's delete has reached the server, and then answered as it is: refused.
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let held = false;
  let refused = 0;
  const attemptId = await logAttempt(
    page,
    id,
    async () => undefined,
    async (route) => {
      held = true;
      await gate;
      const response = await route.fetch();
      if (response.status() === 409) refused += 1;
      await route.fulfill({ response });
    },
  );
  await expect.poll(() => held, { timeout: 30_000 }).toBe(true);
  await page.getByRole("button", { name: "Delete build" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(async () => (await getItem(page, id)).status()).toBe(404);
  release();
  await expect.poll(() => refused, { timeout: 15_000 }).toBe(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await getItem(page, id)).status()).toBe(200);
  await expect
    .poll(async () => (await itemOf(page, id)).photos.map((photo) => photo.attemptId), { timeout: 40_000 })
    .toEqual([attemptId()]);
  expect((await itemOf(page, id)).attempts.map((attempt) => attempt.id)).toEqual([attemptId()]);
  await expect.poll(() => waiting(page), { timeout: 10_000 }).toEqual({ attempts: 0, photos: 0 });
});
