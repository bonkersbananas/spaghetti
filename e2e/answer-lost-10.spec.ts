import { expect, type Page, test } from "@playwright/test";
import { holdAnswer } from "./fixtures/answer-lost";
import { SLICER_FILE_NAME, slicerFile } from "./fixtures/slicer-file";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the moved-idea leftovers (issue 737, decision 0084): what the phone that made an idea still has to send
 * when the other person tidies the idea into a build, when what it sends meets the idea's address in between.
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

type ServerItem = { id: string; note: string; files?: Array<{ id: string; name: string }> };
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

test("words typed on a capture whose create was answered, then moved before the edit was sent, reach the build's note", async ({
  page,
}) => {
  const buildId = await build(page, "Towel hook");
  await page.goto("/ideas");
  await expect(page.getByRole("main")).toBeVisible();
  await page.waitForLoadState("networkidle");
  // The create lands; its answer is held, so the page still has the idea in its outbox with the edit to come.
  const held = await holdAnswer(page, "**/api/items", { method: "POST" });
  await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await expect(sheet).toBeVisible();
  await sheet.getByRole("textbox", { name: "Note" }).fill("Hook with a wider lip");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();
  const sent = await held.landed;
  const id = (sent.postDataJSON() as { id: string }).id;

  await page
    .getByRole("link", { name: /Hook with a wider lip/ })
    .first()
    .click();
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toBeVisible();
  await title.fill("Wide lip hook");
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const open = indexedDB.open("spaghetti");
            open.onsuccess = () => {
              const all = open.result.transaction("outbox").objectStore("outbox").getAll();
              all.onsuccess = () => resolve(JSON.stringify(all.result).includes("Wide lip hook"));
            };
          }),
      ),
    )
    .toBe(true);
  const moved = await page.request.post(`/api/items/${id}/move`, {
    headers: headers(page),
    data: { targetId: buildId },
  });
  expect(moved.status()).toBe(200);
  // The answer comes: the edit is sent to the idea, meets 404, and the create is asked again where the idea went.
  await held.release();

  await expect.poll(async () => (await itemOf(page, buildId)).note, { timeout: 30_000 }).toContain("Wide lip hook");
  expect(((await itemOf(page, buildId)).note.match(/Wide lip hook/g) ?? []).length).toBe(1);
});

test("a slicer file kept for an idea that was moved is sent on when the page finds it gone, and lands in the build", async ({
  page,
}) => {
  const ideaId = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers: headers(page),
    data: { id: ideaId, title: "Clips", note: "" },
  });
  expect(made.ok()).toBe(true);
  const buildId = await build(page, "Towel hook");
  await page.goto(`/ideas/${ideaId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Clips");

  // The upload never gets through (bad signal): the file waits on this device.
  let tries = 0;
  await page.route(`**/api/items/${ideaId}/files/*`, (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    tries += 1;
    return route.abort("connectionreset");
  });
  await page.getByTestId("idea-file-input").setInputFiles({
    name: SLICER_FILE_NAME,
    mimeType: "application/octet-stream",
    buffer: Buffer.from(slicerFile()),
  });
  await expect.poll(() => tries, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  const moved = await page.request.post(`/api/items/${ideaId}/move`, {
    headers: headers(page),
    data: { targetId: buildId },
  });
  expect(moved.status()).toBe(200);

  // Back on the idea (opened anew, as after a killed app): it is gone, and the kept file goes on to the build. Not a
  // reload: the change feed may have told the page of the move already, and the page left the idea for Ideas.
  await page.unroute(`**/api/items/${ideaId}/files/*`);
  await page.goto(`/ideas/${ideaId}`);
  await expect
    .poll(async () => ((await itemOf(page, buildId)).files ?? []).map((f) => f.name), { timeout: 30_000 })
    .toEqual([SLICER_FILE_NAME]);
});

test("a slicer file kept for an idea that was deleted outright stays kept, and no visit uses up its tries", async ({
  page,
}) => {
  const ideaId = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers: headers(page),
    data: { id: ideaId, title: "Clips", note: "" },
  });
  expect(made.ok()).toBe(true);
  await page.goto(`/ideas/${ideaId}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Clips");
  let tries = 0;
  await page.route(`**/api/items/${ideaId}/files/*`, (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    tries += 1;
    return route.abort("connectionreset");
  });
  await page.getByTestId("idea-file-input").setInputFiles({
    name: SLICER_FILE_NAME,
    mimeType: "application/octet-stream",
    buffer: Buffer.from(slicerFile()),
  });
  await expect.poll(() => tries, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);
  const deleted = await page.request.delete(`/api/items/${ideaId}`, { headers: headers(page) });
  expect(deleted.ok()).toBe(true);
  await page.unroute(`**/api/items/${ideaId}/files/*`);

  const kept = () =>
    page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const open = indexedDB.open("spaghetti-item-files");
          open.onerror = () => resolve(-1);
          open.onsuccess = () => {
            const db = open.result;
            if (!db.objectStoreNames.contains("files")) return resolve(0);
            const all = db.transaction("files").objectStore("files").getAll();
            all.onsuccess = () => resolve(all.result.length);
          };
        }),
    );
  // Visits to the gone idea (three, more than the tries a file has) send nothing and keep the file. Each opens the
  // idea's page anew: the change feed may have told the page of the delete, and it left the idea for Ideas.
  for (let visit = 0; visit < 3; visit++) {
    await page.goto(`/ideas/${ideaId}`);
    await expect(page.getByText("This one boiled over")).toBeVisible();
    await page.waitForTimeout(1200);
  }
  expect(await kept()).toBe(1);
  // Brought back (Recently deleted): the file is still there to go with it.
  const restored = await page.request.post(`/api/items/${ideaId}/restore`, { headers: headers(page) });
  expect(restored.ok()).toBe(true);
  await page.goto(`/ideas/${ideaId}`);
  await expect
    .poll(async () => ((await itemOf(page, ideaId)).files ?? []).map((f) => f.name), { timeout: 30_000 })
    .toEqual([SLICER_FILE_NAME]);
});
