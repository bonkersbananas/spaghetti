import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { boxStl } from "./fixtures/model-stl";
import { clearIdeas, signIn } from "./helpers";

/** Principle 7, part 8: comment edits with no connection, model files, wishlists, the AMS and label reads, cut off by a reload. */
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

async function ideaWithComment(page: Page, body: string) {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Comment audit", stage: "idea" },
  });
  await page.request.post(`/api/items/${id}/comments`, {
    headers: headers(page),
    data: { id: crypto.randomUUID(), body },
  });
  await page.goto(`/ideas/${id}`);
  await expect(page.getByText(body)).toBeVisible();
  return id;
}
const serverComments = async (page: Page, id: string) =>
  JSON.stringify(await (await page.request.get(`/api/items/${id}/comments`)).json());
async function startEdit(page: Page, body: string) {
  await page.getByText(body).hover();
  await page.getByRole("button", { name: "Options for your comment" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  return page.getByRole("textbox", { name: "Edit your comment" });
}

test.setTimeout(90_000);
test("a comment edited while the connection is down shows, waits, and is sent once it is back", async ({
  page,
  context,
}) => {
  const id = await ideaWithComment(page, "Old words");
  const box = await startEdit(page, "Old words");
  await context.setOffline(true);
  await box.fill("Typed offline");
  await box.blur();
  await expect(page.getByText("Typed offline")).toBeVisible();
  await context.setOffline(false);
  await expect.poll(() => serverComments(page, id), { timeout: 30_000 }).toContain("Typed offline");
});

test("a comment edit whose save fails stays on screen and goes after a reload", async ({ page }) => {
  const id = await ideaWithComment(page, "Old words");
  await page.route("**/api/comments/*", (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 500, json: { error: { code: "x", message: "no" } } })
      : route.fallback(),
  );
  const box = await startEdit(page, "Old words");
  await box.fill("Typed then 500");
  await box.blur();
  await expect(page.getByText("Typed then 500")).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect(page.getByText("Typed then 500")).toBeVisible();
  await expect.poll(() => serverComments(page, id), { timeout: 30_000 }).toContain("Typed then 500");
});

test("a model file added and the page reloaded at once is on the build", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "File audit", stage: "building" },
  });
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "Add a file" }).click();
  await page
    .getByTestId("idea-file-input")
    .setInputFiles({ name: "audit.stl", mimeType: "model/stl", buffer: Buffer.from(boxStl(20)) });
  await page.reload();
  await expect
    .poll(
      async () =>
        ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: { files: unknown[] } }).item.files
          .length,
      { timeout: 20_000 },
    )
    .toBe(1);
});

test("a model file removed, Undo, then a reload: it is still there", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "File undo audit", stage: "building" },
  });
  const put = await page.request.put(`/api/items/${id}/files/${crypto.randomUUID()}`, {
    headers: headers(page),
    multipart: {
      name: "keep.stl",
      size: String(boxStl(20).length),
      plate: "1",
      plateCount: "1",
      prefill: "{}",
      file: { name: "keep.stl", mimeType: "model/stl", buffer: Buffer.from(boxStl(20)) },
    },
  });
  expect(put.ok()).toBe(true);
  await page.goto(`/builds/${id}`);
  await page.getByRole("button", { name: "More for keep.stl" }).click();
  await page.getByRole("button", { name: "Remove file" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.reload();
  await expect(page.getByRole("region", { name: /^Files/ }).getByText("keep.stl")).toBeVisible();
  const { item } = (await (await page.request.get(`/api/items/${id}`)).json()) as { item: { files: unknown[] } };
  expect(item.files).toHaveLength(1);
});

test("an idea picked for the wishlist and a reload at once: it is on the list", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Wish audit", stage: "idea" } });
  await page.goto("/wishlist");
  await page.getByRole("button", { name: "Pick ideas" }).click();
  const picker = page.getByRole("dialog", { name: "Pick your top ideas" });
  await picker.getByRole("button", { name: "Wish audit" }).click();
  await page.reload();
  await expect
    .poll(async () => JSON.stringify((await (await page.request.get("/api/wishlists")).json()).wishlists), {
      timeout: 15_000,
    })
    .toContain(id);
  await page.request.delete(`/api/wishlists/me/items/${id}`, { headers: headers(page) });
});

test("a spool picked for an AMS slot and a reload at once: it is loaded", async ({ page }) => {
  const spool = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers: headers(page),
    data: { id: spool, material: "PLA", colorName: "Slotty" },
  });
  await page.goto("/pantry");
  await page.getByRole("button", { name: /^A3 empty/ }).click();
  await page
    .getByRole("dialog", { name: "Slot A3" })
    .getByRole("button", { name: /Slotty/ })
    .click();
  await page.reload();
  await expect
    .poll(async () => Object.keys((await (await page.request.get("/api/printer")).json()).slots), { timeout: 15_000 })
    .toEqual(["A3"]);
  await page.request.put("/api/printer/slots/A3", { headers: headers(page), data: { spoolId: null } });
});

test("a label photo picked in New spool and a reload at once: the spool and its photo exist", async ({ page }) => {
  await page.goto("/pantry");
  await page.getByRole("button", { name: "Add a spool" }).click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await expect(sheet.getByText(/Claude fills in what the label says/)).toBeVisible();
  await page.route("**/api/spools/*/photo/*", (route) => route.abort());
  await sheet.getByTestId("spool-photo-input").setInputFiles({
    name: "label-jade.jpg",
    mimeType: "image/jpeg",
    buffer: readFileSync("e2e/fixtures/label-jade.jpg"),
  });
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.reload();
  await expect
    .poll(async () => (await (await page.request.get("/api/spools")).json()).spools.length, { timeout: 20_000 })
    .toBe(1);
  await expect
    .poll(async () => JSON.stringify((await (await page.request.get("/api/spools")).json()).spools[0]), {
      timeout: 30_000,
    })
    .toContain("Jade");
});

test("a coach suggestion dismissed and a reload at once: it stays dismissed", async ({ page }) => {
  const itemId = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id: itemId, title: "Coach audit comb", stage: "building" },
  });
  await page.request.post(`/api/items/${itemId}/attempts`, {
    headers: headers(page),
    data: { id: attemptId, settings: { bedTemperature: 60, estimatedMinutes: 90 }, note: "The corner lifted." },
  });
  await page.request.patch(`/api/attempts/${attemptId}`, { headers: headers(page), data: { outcome: "failed" } });
  await expect
    .poll(async () => (await (await page.request.get(`/api/items/${itemId}`)).json()).item.attempts[0].coach?.status, {
      timeout: 30_000,
    })
    .toBe("ready");
  await page.goto(`/builds/${itemId}`);
  const ideas = page.getByRole("region", { name: "Claude's ideas for the next try" });
  await expect(ideas.getByText("Add a brim")).toBeVisible({ timeout: 30_000 });
  await ideas.getByRole("button", { name: "Dismiss: Add a brim" }).click();
  await page.reload();
  await expect(ideas.getByText("Warm the bed a little")).toBeVisible({ timeout: 30_000 });
  await expect(ideas.getByText("Add a brim")).toHaveCount(0);
});

test("a picture the browser can't read is not kept for another try on every visit", async ({ page }) => {
  await page.goto("/pantry");
  await page.getByRole("button", { name: "Add a spool" }).click();
  const sheet = page.getByRole("dialog", { name: "New spool" });
  await sheet
    .getByTestId("spool-photo-input")
    .setInputFiles({ name: "broken.jpg", mimeType: "image/jpeg", buffer: Buffer.from("not an image") });
  await expect(page.getByText("Couldn't save the photo")).toBeVisible();
  await page.reload();
  await expect(page.getByRole("textbox", { name: "Brand" })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const open = indexedDB.open("spaghetti-spool-photos", 1);
            open.onsuccess = () => {
              const all = open.result.transaction("photos").objectStore("photos").getAll();
              all.onsuccess = () => resolve(all.result.length);
            };
          }),
      ),
    )
    .toBe(0);
  await expect(page.getByText("Couldn't save the photo")).toHaveCount(0);
});
