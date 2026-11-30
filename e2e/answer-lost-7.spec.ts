import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case for an attempt the other phone moves: the attempt's first send lands, its answer
 * is lost, and before the outbox tries again the other person moves it to another build. The retry finds it there,
 * and the photo queued behind it goes with it, instead of being dropped as if the attempt were gone.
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
const itemOf = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: ServerItem }).item;

async function build(page: Page, title: string) {
  const id = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title, stage: "building" },
  });
  expect(made.ok()).toBe(true);
  return id;
}

/**
 * Logs an attempt with a photo in the towel hook. Its send lands and its answer is lost, and so is api()'s own resend
 * under the same key (which the server would answer from memory). Between the two, the other person moves the attempt
 * to the drawer divider. The outbox's next try is a new request. `before` runs once both builds exist.
 */
async function logMovedAttempt(page: Page, before: (from: string) => Promise<unknown> = async () => {}) {
  const from = await build(page, "Towel hook");
  const to = await build(page, "Drawer divider");
  await page.goto(`/builds/${from}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Towel hook");

  await before(from);
  let attemptId = "";
  let lost = 0;
  let moved: Promise<number> | undefined;
  await page.route(`**/api/items/${from}/attempts`, async (route) => {
    if (route.request().method() !== "POST" || lost >= 2) return route.fallback();
    lost += 1;
    if (lost === 1) {
      attemptId = (route.request().postDataJSON() as { id: string }).id;
      await route.fetch();
      moved = page.request
        .post(`/api/attempts/${attemptId}/move`, { headers: headers(page), data: { targetId: to } })
        .then((response) => response.status());
      await moved;
    }
    await route.abort("connectionreset");
  });

  await page.keyboard.press("a");
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("radio", { name: "Spaghetti" }).click();
  await sheet.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await expect(sheet.getByRole("img", { name: "Attempt photo 1" })).toBeVisible();
  await sheet.getByRole("button", { name: "Log attempt" }).click();
  await expect(sheet).toBeHidden();

  await expect.poll(() => lost, { timeout: 10_000 }).toBe(2);
  expect(await moved).toBe(200);
  return { from, to, attemptId };
}

/** What is still waiting in the outbox on this device: attempts and photos. */
const waiting = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ entries: number; attempts: number; photos: number }>((resolve) => {
        const open = indexedDB.open("spaghetti");
        open.onsuccess = () => {
          const all = open.result.transaction("outbox").objectStore("outbox").getAll();
          all.onsuccess = () => {
            const entries = all.result as Array<{ attempts?: unknown[]; photos: unknown[] }>;
            resolve({
              entries: entries.length,
              attempts: entries.reduce((sum, entry) => sum + (entry.attempts?.length ?? 0), 0),
              photos: entries.reduce((sum, entry) => sum + entry.photos.length, 0),
            });
          };
        };
        open.onerror = () => resolve({ entries: -1, attempts: -1, photos: -1 });
      }),
  );

test("a photo queued behind an attempt moved while its answer was lost goes to the build it is in now", async ({
  page,
}) => {
  const { from, to, attemptId } = await logMovedAttempt(page);
  expect((await itemOf(page, to)).attempts.map((attempt) => attempt.id)).toEqual([attemptId]);

  // The outbox tries again on its own: the photo reaches the drawer divider, on the moved attempt.
  await expect
    .poll(async () => (await itemOf(page, to)).photos.map((photo) => photo.attemptId), { timeout: 30_000 })
    .toEqual([attemptId]);
  const now = await itemOf(page, to);
  expect(now.attempts).toEqual([expect.objectContaining({ id: attemptId, outcome: "failed" })]);
  expect(await itemOf(page, from)).toMatchObject({ attempts: [], photos: [] });
  // Nothing of it is left waiting on this phone.
  await expect.poll(async () => (await waiting(page)).entries, { timeout: 10_000 }).toBe(0);
});

test("a photo waiting behind an attempt moved while its answer was lost shows on the build the attempt is in", async ({
  page,
}) => {
  // Its upload fails until the end, so it waits in the outbox after the attempt went through.
  let failing = true;
  const { to, attemptId } = await logMovedAttempt(page, (from) =>
    page.route(`**/api/items/${from}/photos/*`, (route) =>
      failing ? route.abort("connectionreset") : route.fallback(),
    ),
  );
  await expect.poll(() => waiting(page), { timeout: 30_000 }).toEqual({ entries: 1, attempts: 0, photos: 1 });

  await page.goto(`/builds/${to}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Drawer divider");
  await expect(page.getByRole("main").locator('img[src^="blob:"]').first()).toBeVisible();

  failing = false;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect
    .poll(async () => (await itemOf(page, to)).photos.map((photo) => photo.attemptId), { timeout: 60_000 })
    .toEqual([attemptId]);
});
