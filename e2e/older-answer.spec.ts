import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { holdAnswer } from "./fixtures/answer-lost";
import { clearIdeas, signIn } from "./helpers";

/**
 * A page asks for its idea or build as it opens. A tap made before that answer comes (slow signal) is on screen at
 * once, and the answer, read by the server before the tap reached it, must not take it back (lib/older-answers.ts).
 */
const DAY = 24 * 60 * 60 * 1000;
const jpeg = readFileSync("e2e/fixtures/tugboat.jpg");
const headers = (page: Page) => ({ Origin: new URL(page.url()).origin });
const NEWS = "Renamed on the other phone";

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
});

async function make(page: Page, fields: Record<string, unknown>, photos = 0) {
  const id = crypto.randomUUID();
  const data = { id, note: "", createdAt: Date.now() - 40 * DAY, ...fields };
  expect((await page.request.post("/api/items", { headers: headers(page), data })).ok()).toBe(true);
  for (let position = 0; position < photos; position++) {
    const put = await page.request.put(`/api/items/${id}/photos/${crypto.randomUUID()}`, {
      headers: headers(page),
      multipart: {
        width: "400",
        height: "300",
        color: "#8a7766",
        position: String(position),
        large: { name: "l.jpg", mimeType: "image/jpeg", buffer: jpeg },
        thumb: { name: "t.jpg", mimeType: "image/jpeg", buffer: jpeg },
      },
    });
    expect(put.ok()).toBe(true);
  }
  return id;
}

/**
 * Opens the item from its list with the page's own GET answered by the server but held on its way back, does `write`
 * and waits until the server has it, then lets the old answer in. The feed is silent, so nothing else puts right what
 * that answer undoes. The other phone renamed the item before the GET: once the new title shows, the answer is in.
 */
async function writeBeforeTheAnswer(page: Page, id: string, write: () => Promise<unknown>, method: string) {
  await page.route("**/api/changes*", (route) =>
    route.fulfill({ json: { changes: [], cursor: 1, more: false, reset: false } }),
  );
  const { item } = await (await page.request.get(`/api/items/${id}`)).json();
  const list = item.stage === "idea" ? "ideas" : "builds";
  await page.goto(`/${list}`);
  const card = page.locator(`main a[href="/${list}/${id}"]`).first();
  await expect(card).toBeVisible();
  await page.request.patch(`/api/items/${id}`, { headers: headers(page), data: { title: NEWS } });
  const old = await holdAnswer(page, `**/api/items/${id}`, { method: "GET" });
  await card.click();
  await old.landed;
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(item.title);
  const saved = page.waitForResponse((response) => response.request().method() === method && response.ok());
  await write();
  await saved;
  await old.release();
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue(NEWS);
}

test("a tag suggestion put away before the idea's answer comes stays away", async ({ page }) => {
  await make(page, { title: "Spice rack", tags: ["Kitchen"] });
  const id = await make(page, { title: "Jar lid", note: "Kitchen jar, 70 mm" });
  await writeBeforeTheAnswer(page, id, () => page.getByRole("button", { name: "Not Kitchen" }).click(), "PUT");
  await expect(page.getByRole("button", { name: "Add tag Kitchen, suggested" })).toHaveCount(0);
});

test("a tag taken off before the idea's answer comes stays off", async ({ page }) => {
  const id = await make(page, { title: "Jar lid", tags: ["Kitchen"] });
  await writeBeforeTheAnswer(page, id, () => page.getByRole("button", { name: "Take off Kitchen" }).click(), "DELETE");
  await expect(page.getByRole("button", { name: "Take off Kitchen" })).toHaveCount(0);
});

test("a tag added before the idea's answer comes stays on", async ({ page }) => {
  await make(page, { title: "Spice rack", tags: ["Kitchen"] });
  const id = await make(page, { title: "Jar lid", note: "Kitchen jar, 70 mm" });
  const offer = page.getByRole("button", { name: "Add tag Kitchen, suggested" });
  await writeBeforeTheAnswer(page, id, () => offer.click(), "PUT");
  await expect(page.getByRole("button", { name: "Take off Kitchen" })).toBeVisible();
});

test("Up next picked before the idea's answer comes stays picked", async ({ page }) => {
  const id = await make(page, { title: "Jar lid" });
  const chip = page.getByRole("button", { name: "Up next", pressed: false });
  await writeBeforeTheAnswer(page, id, () => chip.click(), "PATCH");
  await expect(page.getByRole("button", { name: "Up next", pressed: true })).toBeVisible();
});

test("a reaction given before the idea's answer comes stays", async ({ page }) => {
  const id = await make(page, { title: "Jar lid" });
  const give = async () => {
    await page.getByRole("button", { name: "React to this idea" }).click();
    await page.getByRole("group", { name: "Reactions" }).getByRole("button", { name: "🤌" }).click();
  };
  await writeBeforeTheAnswer(page, id, give, "PUT");
  await expect(
    page.getByRole("list", { name: "Reactions" }).getByRole("button", { name: /🤌, from You/ }),
  ).toBeVisible();
});

test("a photo removed before the idea's answer comes stays removed", async ({ page }) => {
  const id = await make(page, { title: "Jar lid" }, 2);
  const remove = async () => {
    await page.getByRole("button", { name: "Photo 1, the cover" }).click();
    const menu = page.getByRole("dialog", { name: "Photo 1 of 2" });
    await menu.getByRole("button", { name: "Remove photo" }).click();
  };
  await writeBeforeTheAnswer(page, id, remove, "DELETE");
  await expect(page.getByRole("figure")).toHaveCount(1);
});

test("a build shelved before its answer comes stays shelved", async ({ page }) => {
  const id = await make(page, { title: "Jar lid", stage: "building" });
  await writeBeforeTheAnswer(
    page,
    id,
    () => page.getByRole("button", { name: "Shelve", exact: true }).click(),
    "PATCH",
  );
  await expect(page.getByRole("button", { name: "Pick up again" })).toBeVisible();
});

test("a part added before the build's answer comes stays", async ({ page }) => {
  const id = await make(page, { title: "Jar lid", stage: "building" });
  const add = async () => {
    await page.getByRole("button", { name: "Add parts" }).click();
    await page.getByRole("textbox", { name: "New part" }).fill("Hull half");
    await page.keyboard.press("Enter");
  };
  await writeBeforeTheAnswer(page, id, add, "PUT");
  await expect(page.getByRole("textbox", { name: "Name of Hull half" })).toBeVisible();
});

test("a new Up next order that waits for another idea's change isn't put back by an answer", async ({ page }) => {
  const day = Date.now() - 40 * DAY;
  const [first, second, third, fourth] = [
    await make(page, { title: "First", createdAt: day + 3 }),
    await make(page, { title: "Second", createdAt: day + 2 }),
    await make(page, { title: "Third", createdAt: day + 1 }),
    await make(page, { title: "Fourth", createdAt: day }),
  ];
  const patch = (id: string, data: Record<string, unknown>) =>
    page.request.patch(`/api/items/${id}`, { headers: headers(page), data });
  for (const id of [first, second]) await patch(id, { upNext: true });
  await page.goto("/ideas");
  const queue = page.getByRole("list", { name: "Up next" }).locator("a[href^='/ideas/']");
  const hrefs = () => queue.evaluateAll((links) => [...new Set(links.map((link) => link.getAttribute("href")))]);
  await expect.poll(hrefs).toEqual([`/ideas/${first}`, `/ideas/${second}`]);
  // The third joins, its answer slow; the order waits for it.
  const slow = await holdAnswer(page, `**/api/items/${third}`, { method: "PATCH" });
  await page.locator(`main a[href="/ideas/${third}"]`).first().focus();
  await page.keyboard.press("u");
  await slow.landed;
  await queue.nth(1).focus();
  await page.keyboard.press("[");
  await expect.poll(hrefs).toEqual([`/ideas/${second}`, `/ideas/${first}`, `/ideas/${third}`]);
  // The other phone's news brings the list, which has the old order still.
  await patch(fourth, { title: NEWS });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.locator(`main a[href="/ideas/${fourth}"]`).first()).toContainText(NEWS);
  expect(await hrefs()).toEqual([`/ideas/${second}`, `/ideas/${first}`, `/ideas/${third}`]);
  const ordered = page.waitForResponse((response) => response.url().endsWith("/up-next/order"));
  await slow.release();
  expect((await ordered).ok()).toBe(true);
  expect(await hrefs()).toEqual([`/ideas/${second}`, `/ideas/${first}`, `/ideas/${third}`]);
});

test("words the other phone added stay, though something is tapped before they come", async ({ page, browser }) => {
  const id = await make(page, { title: "Jar lid", note: "For the jam jars." });
  const addToNote = async (on: Page, text: string) => {
    await on.getByRole("button", { name: "Edit note" }).click();
    await on.getByRole("textbox", { name: "Note", exact: true }).press("ControlOrMeta+End");
    await on.keyboard.type(text);
  };
  // This phone has the idea as it was, and its feed says nothing.
  await page.route("**/api/changes*", (route) =>
    route.fulfill({ json: { changes: [], cursor: 1, more: false, reset: false } }),
  );
  await page.goto("/ideas");
  const card = page.locator(`main a[href="/ideas/${id}"]`).first();
  await expect(card).toBeVisible();

  // The other phone adds to the note.
  const words = async () => (await (await page.request.get(`/api/items/${id}`)).json()).item.note;
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const other = await context.newPage();
  await signIn(other);
  await other.goto(`/ideas/${id}`);
  await addToNote(other, " Theirs: 70 mm.");
  await expect.poll(words).toBe("For the jam jars. Theirs: 70 mm.");
  await context.close();

  // Opened here on a slow line: Up next is tapped before the answer is in, then something is added to the note.
  const slow = await holdAnswer(page, `**/api/items/${id}`, { method: "GET" });
  await card.click();
  await slow.landed;
  await expect(page.getByRole("button", { name: "Edit note" })).toBeVisible();
  const saved = page.waitForResponse((response) => response.request().method() === "PATCH" && response.ok());
  await page.getByRole("button", { name: "Up next", pressed: false }).click();
  await saved;
  await slow.release();
  // A second on, whatever the field says is added to.
  await page.waitForTimeout(1000);
  await addToNote(page, " Mine: the red one.");
  await expect.poll(words).toBe("For the jam jars. Theirs: 70 mm. Mine: the red one.");
});
