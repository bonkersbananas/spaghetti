import { expect, type Page, test } from "@playwright/test";
import { holdAnswer, killAndReopen, loseAnswer } from "./fixtures/answer-lost";
import { signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case, part eight: what a page left kept on the device always ends (docs/decisions/0083),
 * a delete is sent once, and words that come back never join words being typed.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });
const tag = () => Math.random().toString(36).slice(2, 7);

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  if (!page.isClosed()) await page.unrouteAll({ behavior: "ignoreErrors" });
});

async function idea(page: Page, title: string) {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title, note: "" } });
  return id;
}
const messageBox = (page: Page) => page.getByRole("textbox", { name: /Say something to/ });
const addField = (page: Page) => page.getByRole("textbox", { name: "Add something to buy" });
const thread = (page: Page) => page.getByRole("list", { name: "Comments" });
const draftOf = (page: Page, id: string) =>
  page.evaluate((key) => localStorage.getItem(key), `spaghetti.comment-draft.${id}`);
const commentsOf = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/items/${id}/comments`)).json()) as { comments: { id: string; body: string }[] })
    .comments;

/** Fails the matching POSTs (no answer, never landed) while `failing` says so; counts them. */
async function failPosts(page: Page, url: string) {
  const state = { failed: 0, failing: true, lastAt: 0 };
  await page.route(url, (route) => {
    if (route.request().method() !== "POST" || !state.failing) return route.fallback();
    state.failed += 1;
    state.lastAt = Date.now();
    return route.abort("connectionreset");
  });
  return state;
}

/**
 * A failed send makes the app read-only until its probe of the connection answers. Returns a wait for the first probe
 * answered after `since()` (the last failure): never one that came before it, and never a silent timeout.
 */
function probes(page: Page) {
  const answered: number[] = [];
  page.on("response", (response) => {
    if (response.url().endsWith("/api/health") && response.ok()) answered.push(Date.now());
  });
  return (since: () => number) =>
    expect.poll(() => answered.some((at) => at > since()), { timeout: 15_000 }).toBe(true);
}

/** The GETs of `url` wait for the returned release. */
async function slowGet(page: Page, url: string) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(url, async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await gate;
    await route.fallback();
  });
  return release;
}

/** The DELETEs matching `url` are held until the returned release, and counted. */
async function holdDeletes(page: Page, url: string | RegExp) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = { count: 0, release: () => release() };
  await page.route(url, async (route) => {
    if (route.request().method() !== "DELETE") return route.fallback();
    state.count += 1;
    await gate;
    await route.fallback();
  });
  return state;
}

/** Fetches the screen's thread or list again (the change feed, on focus), and waits for that answer. */
async function refetch(page: Page, path: string) {
  const answered = page.waitForResponse(
    (r) => r.request().method() === "GET" && new URL(r.url()).pathname === path && r.ok(),
  );
  // The feed's code comes once the app is idle: a focus before it started is not heard, so ask again until it answers.
  const done = answered.then(() => true);
  while (!(await Promise.race([done, page.waitForTimeout(500).then(() => false)]))) {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  }
}

async function deleteFromMenu(page: Page, text: string) {
  await thread(page).getByText(text, { exact: true }).hover();
  await page.getByRole("button", { name: "Options for your comment" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
}

test("a line the server refuses while the person is in the field says it comes back once they leave it", async ({
  page,
}) => {
  const glue = `Glue ${tag()}`;
  await page.goto("/shopping");
  await page.route("**/api/shopping-items", async (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !(request.postData() ?? "").includes(glue)) return route.fallback();
    await route.fulfill({
      status: 422,
      contentType: "application/json",
      body: JSON.stringify({
        error: { code: "too_many", message: "The list is full. Take a few things off it first." },
      }),
    });
  });
  await addField(page).fill(glue);
  await addField(page).press("Enter");
  await expect(page.getByText("The list is full. Take a few things off it first.", { exact: false })).toBeVisible();
  // Said once, under the field (not repeated in the toast).
  await expect(
    page.getByRole("status").filter({ hasText: `${glue} goes back in the field when you leave it.` }),
  ).toBeVisible();
  await addField(page).blur();
  await expect(addField(page)).toHaveValue(glue);
});

test("words a killed page left unsent for an idea deleted since go back into its box", async ({ page }) => {
  const id = await idea(page, "Gone since");
  await page.goto(`/ideas/${id}`);
  const failing = await failPosts(page, `**/api/items/${id}/comments`);
  await messageBox(page).fill("Brim helped");
  await messageBox(page).press("Enter");
  await expect.poll(() => failing.failed).toBe(2);
  let open = () => {};
  const { page: next, context } = await killAndReopen(page, `/ideas/${id}`, async (fresh) => {
    open = await slowGet(fresh, `**/api/items/${id}/comments`);
  });
  await expect(messageBox(next)).toBeVisible();
  // The other person deletes the idea before this page's thread answers.
  expect((await next.request.delete(`/api/items/${id}`, { headers: headers(next) })).ok()).toBe(true);
  const answered = next.waitForResponse(
    (r) => r.request().method() === "GET" && new URL(r.url()).pathname === `/api/items/${id}/comments`,
  );
  open();
  expect((await answered).status()).toBe(404);
  // Nothing can be sent there now: the words are in the idea's box (back if it is undeleted), the send settled.
  await expect.poll(() => draftOf(next, id)).toBe("Brim helped");
  const kept = await next.evaluate(() => JSON.parse(localStorage.getItem("spaghetti:kept-ids") ?? "{}"));
  expect(Object.values(kept).filter((entry) => (entry as { what: string }).what.includes(id))).toEqual([
    expect.objectContaining({ back: true, words: "Brim helped" }),
  ]);
  await context.close();
});

test("a comment deleted while its send was on its way is deleted once, also when the thread is fetched meanwhile", async ({
  page,
}) => {
  const id = await idea(page, "Delete once");
  await page.goto(`/ideas/${id}`);
  const held = await holdAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  const deletes = await holdDeletes(page, "**/api/comments/*");
  await messageBox(page).fill("Delete me once");
  await messageBox(page).press("Enter");
  await held.landed;
  await deleteFromMenu(page, "Delete me once");
  await held.release();
  // Its send landed and was answered: its delete goes, and is slow. The thread is fetched meanwhile.
  await expect.poll(() => deletes.count).toBe(1);
  await refetch(page, `/api/items/${id}/comments`);
  await expect(thread(page).getByText("Delete me once", { exact: true })).toHaveCount(0);
  deletes.release();
  await expect.poll(async () => (await commentsOf(page, id)).length).toBe(0);
  expect(deletes.count).toBe(1);
});

test("a line taken off while its add was on its way is deleted once, also when the list is fetched meanwhile", async ({
  page,
}) => {
  const glue = `Glue ${tag()}`;
  await page.goto("/shopping");
  const held = await holdAnswer(page, "**/api/shopping-items", { method: "POST" });
  const deletes = await holdDeletes(page, /\/api\/shopping-items\/[^/]+$/);
  await addField(page).fill(glue);
  await addField(page).press("Enter");
  await held.landed;
  await page.getByRole("button", { name: glue, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await held.release();
  await expect.poll(() => deletes.count).toBe(1);
  await refetch(page, "/api/shopping-items");
  await expect(page.getByRole("checkbox", { name: `Bought: ${glue}` })).toHaveCount(0);
  deletes.release();
  const onList = async () =>
    (
      (await (await page.request.get("/api/shopping-items")).json()) as { shoppingItems: Array<{ name: string }> }
    ).shoppingItems.filter((item) => item.name === glue).length;
  await expect.poll(onList).toBe(0);
  expect(deletes.count).toBe(1);
});

test("words that couldn't be sent while a new message is being typed wait, and never join it", async ({ page }) => {
  const id = await idea(page, "Never joined");
  await page.goto(`/ideas/${id}`);
  const failing = await failPosts(page, `**/api/items/${id}/comments`);
  const backOnline = probes(page);
  await messageBox(page).fill("Done");
  await messageBox(page).press("Enter");
  // While it is tried again the person writes the next message.
  await expect.poll(() => failing.failed).toBe(2);
  await messageBox(page).fill("with the brim");
  await expect(page.getByText("That may not have gone through").first()).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("It'll be back in the box when you leave it.")).toBeVisible();
  await expect(messageBox(page)).toHaveValue("with the brim");
  failing.failing = false;
  // The failed tries made the app read-only until its probe finds the connection back.
  await backOnline(() => failing.lastAt);
  const sent = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith(`/api/items/${id}/comments`) && r.ok(),
  );
  await messageBox(page).press("Enter");
  await sent;
  await expect(messageBox(page)).toHaveValue("");
  // Left empty: the words that waited are in the box, on their own.
  await messageBox(page).blur();
  await expect(messageBox(page)).toHaveValue("Done");
  await messageBox(page).press("Enter");
  await expect
    .poll(async () => (await commentsOf(page, id)).map((c) => c.body).sort())
    .toEqual(["Done", "with the brim"]);
});

// Guards this pull request's focus bookkeeping (a field removed while focused must say so), not a bug of main: main put
// the words back whatever the focus.
test("on a phone, words that couldn't be sent from the closed sheet are back in the box", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "the message sheet is the phone's");
  const id = await idea(page, "Sheet closed");
  await page.goto(`/ideas/${id}`);
  const failing = await failPosts(page, `**/api/items/${id}/comments`);
  await page.getByRole("button", { name: /Say something to/ }).click();
  await messageBox(page).fill("Brim helped");
  // As on iOS, where a tap on a button leaves the focus in the field: the sheet closes around a focused field.
  await page.getByRole("button", { name: "Send" }).evaluate((button) => (button as HTMLButtonElement).click());
  // The sheet closes with the send: nobody is typing in the box now.
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => failing.failed, { timeout: 20_000 }).toBe(6);
  await expect(page.getByText("Your message is back in the box.")).toBeVisible();
  expect(await draftOf(page, id)).toBe("Brim helped");
});

test("words waiting for the box come in when it is sent with the mouse, without leaving it first", async ({ page }) => {
  const id = await idea(page, "Mouse send");
  await page.goto(`/ideas/${id}`);
  const failing = await failPosts(page, `**/api/items/${id}/comments`);
  const backOnline = probes(page);
  await messageBox(page).fill("Done");
  await messageBox(page).press("Enter");
  await expect.poll(() => failing.failed).toBe(2);
  await messageBox(page).fill("with the brim");
  await expect(page.getByText("It'll be back in the box when you leave it.")).toBeVisible({ timeout: 20_000 });
  failing.failing = false;
  await backOnline(() => failing.lastAt);
  const sent = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith(`/api/items/${id}/comments`) && r.ok(),
  );
  await page.getByRole("button", { name: "Send" }).click();
  await sent;
  // The box emptied with nobody in it: the words that waited are there, no focus or blur needed.
  await expect(messageBox(page)).toHaveValue("Done");
});

test("Undo of a comment whose send failed while deleted brings its words back, also after a fetch settled it", async ({
  page,
}) => {
  const id = await idea(page, "Undo after a fetch");
  await page.goto(`/ideas/${id}`);
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  const backOnline = probes(page);
  await messageBox(page).fill("Kept words");
  await messageBox(page).press("Enter");
  await lost.landed(1);
  await deleteFromMenu(page, "Kept words");
  // The pointer rests on the Undo toast, which keeps it up.
  await page.getByText("Comment deleted").hover();
  // Every try lands and loses its answer; then the connection is back and the thread is fetched: it deletes the
  // comment it finds, as asked.
  // (Its last try is two sends; the probe for its failure answers after the first of them.)
  await lost.landed(5);
  const lastTry = Date.now();
  const deleted = page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes("/api/comments/"), {
    timeout: 20_000,
  });
  await lost.landed(6);
  await lost.stop();
  await backOnline(() => lastTry);
  // Still up after all that waiting (a failure here says the toast went, not that the page was slow to answer).
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible({ timeout: 1000 });
  // Something new in the thread (written on another device) makes the page fetch it.
  await page.request.post(`/api/items/${id}/comments`, {
    headers: headers(page),
    data: { id: crypto.randomUUID(), body: "From the laptop" },
  });
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  expect((await deleted).ok()).toBe(true);
  // The person has started the next message, then changes their mind about the delete.
  await messageBox(page).fill("Next");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(messageBox(page)).toHaveValue("Next");
  // The words wait for the box (never joined to "Next"), and come in once it is left empty.
  await messageBox(page).fill("");
  await messageBox(page).blur();
  await expect(messageBox(page)).toHaveValue("Kept words");
});

test("a comment deleted before its send was answered stays deleted after its idea is deleted and brought back", async ({
  page,
}) => {
  const id = await idea(page, "Brought back");
  await page.goto(`/ideas/${id}`);
  const held = await holdAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await messageBox(page).fill("Take it back");
  await messageBox(page).press("Enter");
  await held.landed;
  await deleteFromMenu(page, "Take it back");
  // The page is killed before the send's answer: the delete is kept on the device, to be made later.
  let open = () => {};
  const { page: next, context } = await killAndReopen(page, `/ideas/${id}`, async (fresh) => {
    open = await slowGet(fresh, `**/api/items/${id}/comments`);
  });
  await expect(messageBox(next)).toBeVisible();
  expect((await next.request.delete(`/api/items/${id}`, { headers: headers(next) })).ok()).toBe(true);
  const gone = next.waitForResponse(
    (r) => r.request().method() === "GET" && new URL(r.url()).pathname === `/api/items/${id}/comments`,
  );
  open();
  expect((await gone).status()).toBe(404);
  // The idea comes back (Undo, Recently deleted), and its thread is opened again: the comment is deleted then.
  const deleted = next.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes("/api/comments/"));
  expect((await next.request.post(`/api/items/${id}/restore`, { headers: headers(next) })).ok()).toBe(true);
  await next.reload();
  expect((await deleted).ok()).toBe(true);
  expect(await commentsOf(next, id)).toEqual([]);
  await context.close();
});
