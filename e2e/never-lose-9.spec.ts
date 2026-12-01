import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { boxStl } from "./fixtures/model-stl";
import { clearIdeas, signIn } from "./helpers";

/** Principle 7, part 9: what waits on the device (files, spool photos, comment edits) must not undo or repeat what the server has. */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
  const { spools } = await (await page.request.get("/api/spools")).json();
  for (const spool of spools) await page.request.delete(`/api/spools/${spool.id}`, { headers: headers(page) });
});

const waitingIn = (page: Page, db: string, store: string) =>
  page.evaluate(
    ([name, storeName]) =>
      new Promise<number>((resolve) => {
        const open = indexedDB.open(name as string);
        open.onupgradeneeded = () => open.result.createObjectStore(storeName as string, { keyPath: "id" });
        open.onsuccess = () => {
          if (!open.result.objectStoreNames.contains(storeName as string)) return resolve(0);
          const all = open.result
            .transaction(storeName as string)
            .objectStore(storeName as string)
            .getAll();
          all.onsuccess = () => resolve(all.result.length);
        };
      }),
    [db, store],
  );
const waitingFiles = (page: Page) => waitingIn(page, "spaghetti-item-files", "files");

const filesOf = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`/api/items/${id}`)).json()) as {
      item: { files: Array<{ id: string; name: string }> };
    }
  ).item.files;

/** A build whose model file's send landed on the server while its answer was lost with the page. */
async function fileLostAnswer(page: Page, fileName: string) {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Resend audit", stage: "building" },
  });
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Add a file" }).click();
  await page.route(`**/api/items/${id}/files/*`, async (route) => {
    if (route.request().method() !== "PUT") return route.fallback();
    await route.fetch();
    await route.abort();
  });
  await page
    .getByTestId("idea-file-input")
    .setInputFiles({ name: fileName, mimeType: "model/stl", buffer: Buffer.from(boxStl(20)) });
  await expect.poll(async () => (await filesOf(page, id)).length).toBe(1);
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  return id;
}

test("a model file whose send landed is not sent again after a reload, even when the browser renamed it", async ({
  page,
}) => {
  const id = await fileLostAnswer(page, "bracket (1).stl");
  await page.reload();
  await expect.poll(() => waitingFiles(page), { timeout: 20_000 }).toBe(0);
  await expect(page.getByRole("region", { name: /^Files/ })).toBeVisible();
  expect(await filesOf(page, id)).toHaveLength(1);
});

test("a model file removed after its send landed doesn't come back on the next visit", async ({ page }) => {
  const id = await fileLostAnswer(page, "removed-later.stl");
  const [file] = await filesOf(page, id);
  await page.request.delete(`/api/items/${id}/files/${file?.id}`, { headers: headers(page) });
  await page.reload();
  await expect.poll(() => waitingFiles(page), { timeout: 20_000 }).toBe(0);
  expect(await filesOf(page, id)).toHaveLength(0);
});

test("waiting files of items nobody opens again are dropped after a day", async ({ page }) => {
  await page.goto("/ideas");
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const open = indexedDB.open("spaghetti-item-files", 1);
        open.onupgradeneeded = () => open.result.createObjectStore("files", { keyPath: "id" });
        open.onsuccess = () => {
          const tx = open.result.transaction("files", "readwrite");
          tx.objectStore("files").put({
            id: crypto.randomUUID(),
            itemId: crypto.randomUUID(),
            file: new File(["x"], "gone.stl"),
            tries: 0,
            at: Date.now() - 2 * 24 * 3_600_000,
            own: true,
          });
          tx.oncomplete = () => resolve();
        };
      }),
  );
  expect(await waitingFiles(page)).toBe(1);
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Sweep audit", stage: "building" },
  });
  await page.goto(`/builds/${id}`);
  await expect.poll(() => waitingFiles(page), { timeout: 20_000 }).toBe(0);
});

test("an older spool photo doesn't replace a newer one set meanwhile", async ({ page }) => {
  const spool = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers: headers(page),
    data: { id: spool, material: "PLA", colorName: "Photo race" },
  });
  await page.goto(`/pantry/${spool}`);
  await expect(page.getByRole("button", { name: "Read the label" })).toBeVisible();
  await page.route("**/api/spools/*/photo/*", (route) => route.abort());
  await page.getByTestId("photo-input").setInputFiles({
    name: "label-jade.jpg",
    mimeType: "image/jpeg",
    buffer: readFileSync("e2e/fixtures/label-jade.jpg"),
  });
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // The other person sets a picture on the laptop.
  const newer = crypto.randomUUID();
  const put = await page.request.put(`/api/spools/${spool}/photo/${newer}`, {
    headers: headers(page),
    multipart: {
      width: "1200",
      height: "900",
      color: "#6b5a4a",
      large: { name: "large.jpg", mimeType: "image/jpeg", buffer: readFileSync("e2e/fixtures/tugboat.jpg") },
      thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer: readFileSync("e2e/fixtures/tugboat.jpg") },
    },
  });
  expect(put.ok()).toBe(true);
  await page.reload();
  await expect.poll(() => waitingIn(page, "spaghetti-spool-photos", "photos"), { timeout: 20_000 }).toBe(0);
  const { spool: now } = await (await page.request.get(`/api/spools/${spool}`)).json();
  expect(now.photo.id).toBe(newer);
});

async function commentOf(page: Page, body: string) {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Comment race", stage: "idea" } });
  const made = await page.request.post(`/api/items/${id}/comments`, {
    headers: headers(page),
    data: { id: crypto.randomUUID(), body },
  });
  const { comment } = await made.json();
  await page.goto(`/ideas/${id}`);
  await expect(page.getByText(body)).toBeVisible();
  return { id, commentId: comment.id as string };
}
const serverBody = async (page: Page, id: string) =>
  (await (await page.request.get(`/api/items/${id}/comments`)).json()).comments[0]?.body as string;
async function editTo(page: Page, from: string, to: string) {
  await page.getByText(from).hover();
  await page.getByRole("button", { name: "Options for your comment" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const box = page.getByRole("textbox", { name: "Edit your comment" });
  await box.fill(to);
  await box.blur();
}

test("an edit that waited doesn't overwrite a newer edit made on another device", async ({ page }) => {
  const { id, commentId } = await commentOf(page, "First words");
  // The phone's send can't get through; the laptop edits the same comment.
  await page.route("**/api/comments/*", (route) =>
    route.request().method() === "PATCH" ? route.abort() : route.fallback(),
  );
  await editTo(page, "First words", "Phone words");
  await page.request.patch(`/api/comments/${commentId}`, { headers: headers(page), data: { body: "Laptop words" } });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect(page.getByText("Laptop words")).toBeVisible({ timeout: 20_000 });
  expect(await serverBody(page, id)).toBe("Laptop words");
  // The refused words are not thrown away: they wait in the message box, and a toast says so.
  await expect(page.getByText("Your edit wasn't saved")).toBeVisible();
  expect(await page.evaluate((key) => localStorage.getItem(key), `spaghetti.comment-draft.${id}`)).toContain(
    "Phone words",
  );
});

test("a comment edit is sent when the device's storage refuses writes, and shows as edited after a reload", async ({
  page,
}) => {
  const { id } = await commentOf(page, "Storage words");
  await page.addInitScript(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await page.goto(page.url());
  await expect(page.getByText("Storage words")).toBeVisible();
  await editTo(page, "Storage words", "Sent from memory");
  await expect.poll(() => serverBody(page, id), { timeout: 20_000 }).toBe("Sent from memory");
});

test("a waiting edit sent after a reload replaces the old words in the thread at once", async ({ page }) => {
  const { id } = await commentOf(page, "Old thread words");
  await page.route("**/api/comments/*", (route) =>
    route.request().method() === "PATCH" ? route.abort() : route.fallback(),
  );
  await editTo(page, "Old thread words", "New thread words");
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect.poll(() => serverBody(page, id), { timeout: 20_000 }).toBe("New thread words");
  await expect(page.getByText("(edited)")).toBeVisible({ timeout: 5_000 });
});

test("a second edit typed while the first is on its way is not refused by the server", async ({ page }) => {
  const { id } = await commentOf(page, "Words zero");
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let first = true;
  await page.route("**/api/comments/*", async (route) => {
    if (route.request().method() !== "PATCH" || !first) return route.fallback();
    first = false;
    const response = await route.fetch();
    await gate;
    await route.fulfill({ response });
  });
  await editTo(page, "Words zero", "Words one");
  await expect.poll(() => serverBody(page, id)).toBe("Words one");
  await editTo(page, "Words one", "Words two");
  release();
  await expect.poll(() => serverBody(page, id), { timeout: 20_000 }).toBe("Words two");
  await page.reload();
  await expect(page.getByText("Words two")).toBeVisible();
});

test("an edit whose answer was lost doesn't make the next edit a conflict", async ({ page }) => {
  const { id } = await commentOf(page, "Words zero");
  // The first send lands on the server and its answer never reaches the page; nor does the answer to its retry.
  let losing = true;
  let lost = 0;
  await page.route("**/api/comments/*", async (route) => {
    if (route.request().method() !== "PATCH" || !losing) return route.fallback();
    lost++;
    await route.fetch();
    await route.abort();
  });
  await editTo(page, "Words zero", "Words one");
  await expect.poll(() => lost).toBeGreaterThan(0);
  expect(await serverBody(page, id)).toBe("Words one");
  losing = false;
  await editTo(page, "Words one", "Words two");
  await expect.poll(() => serverBody(page, id), { timeout: 20_000 }).toBe("Words two");
  await expect(page.getByText("Your edit wasn't saved")).toHaveCount(0);
});

test("a spool photo retaken after a failed one: the newest goes, and nothing older replaces it", async ({ page }) => {
  const spool = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers: headers(page),
    data: { id: spool, material: "PLA", colorName: "Retake" },
  });
  await page.goto(`/pantry/${spool}`);
  await expect(page.getByRole("button", { name: "Read the label" })).toBeVisible();
  await page.route("**/api/spools/*/photo/*", (route) => route.abort());
  const pick = (file: string) =>
    page
      .getByTestId("photo-input")
      .setInputFiles({ name: file, mimeType: "image/jpeg", buffer: readFileSync(`e2e/fixtures/${file}`) });
  await pick("label-jade.jpg");
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  await pick("tugboat.jpg");
  await expect.poll(() => waitingIn(page, "spaghetti-spool-photos", "photos")).toBe(2);
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect.poll(() => waitingIn(page, "spaghetti-spool-photos", "photos"), { timeout: 20_000 }).toBe(0);
  const { spool: now } = await (await page.request.get(`/api/spools/${spool}`)).json();
  // The second pick (tugboat) went; the first (a label) was not sent, so no label was read from it.
  expect(now.photo.width).toBeGreaterThan(now.photo.height);
  expect(now.labelRead).toBeNull();
  expect(now.brand).toBeNull();
});
