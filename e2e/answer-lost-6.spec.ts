import { expect, type Page, type Route, test } from "@playwright/test";
import { SEED_USERS } from "../scripts/lib/local-app.ts";
import { hangPosts, holdAnswer, killAndReopen, loseAnswer } from "./fixtures/answer-lost";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case, part six: sending a comment or a shopping line again after a lost answer
 * (docs/decisions/0083). Each send is kept on the device until an answer comes; the next answer of its thread or list
 * says whether it landed, and one that didn't is sent again under its id. Words that couldn't be sent go back where they
 * were typed, once, and never into words typed since.
 *
 * A killed page (a crash, Android killing the app, iOS evicting it: no pagehide, nothing after) is a new browser context
 * opened with the storage the page had at that moment (`killAndReopen`); the old page is closed after the copy is
 * taken, so nothing it does on its way out reaches the new one.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });
const tag = () => Math.random().toString(36).slice(2, 7);

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  if (!page.isClosed()) await page.unrouteAll({ behavior: "ignoreErrors" });
  // Ideas made here would stay in this worker's database for whichever spec runs next (keyboard-lists counts its inbox).
  await clearIdeas(page);
});
/** A failed send makes the app offline (read-only) until its probe of the connection answers. */
const backOnline = (page: Page) =>
  page.waitForResponse((r) => r.url().endsWith("/api/health") && r.ok(), { timeout: 12_000 }).catch(() => undefined);

async function idea(page: Page, title: string) {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title, note: "" } });
  return id;
}
const bodies = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/items/${id}/comments`)).json()) as { comments: { body: string }[] }).comments
    .map((c) => c.body)
    .sort();
const messageBox = (page: Page) => page.getByRole("textbox", { name: /Say something to/ });
const posted = (page: Page, path: string) =>
  page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === path && r.ok());
const fetched = (page: Page, path: string) =>
  page.waitForResponse((r) => r.request().method() === "GET" && new URL(r.url()).pathname === path && r.ok());

/** Fails the matching POSTs (no answer, never landed) while `failing` says so; counts them. */
async function failPosts(page: Page, url: string, when: (route: Route) => boolean = () => true) {
  const state = { failed: 0, failing: true };
  await page.route(url, (route) => {
    if (route.request().method() !== "POST" || !state.failing || !when(route)) return route.fallback();
    state.failed += 1;
    return route.abort("connectionreset");
  });
  return state;
}

/** The GET of `url` waits for the returned release: the server's answer is slow. */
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

// --- comments ------------------------------------------------------------------------------------------------------

test("a comment whose page was killed while it waited to be sent again is sent on the next visit, once", async ({
  page,
}) => {
  const id = await idea(page, "Killed while waiting");
  await page.goto(`/ideas/${id}`);
  const failing = await failPosts(page, `**/api/items/${id}/comments`);
  await messageBox(page).fill("Brim helped");
  await messageBox(page).press("Enter");
  // The first send and its own resend failed: it waits to be tried again, and the page is killed.
  await expect.poll(() => failing.failed).toBe(2);
  let sent: Promise<unknown> = Promise.resolve();
  const { page: next, context } = await killAndReopen(page, `/ideas/${id}`, async (fresh) => {
    sent = posted(fresh, `/api/items/${id}/comments`);
  });
  await sent;
  expect(await bodies(next, id)).toEqual(["Brim helped"]);
  await expect(next.getByRole("list", { name: "Comments" }).getByText("Brim helped")).toHaveCount(1);
  await expect(messageBox(next)).toHaveValue("");
  await context.close();
});

test("a comment whose first send hung when the app was closed is sent on the next visit, once", async ({ page }) => {
  const id = await idea(page, "Hung send");
  await page.goto(`/ideas/${id}`);
  // Bad Wi-Fi: the request never gets anywhere, and no answer comes.
  const hung = await hangPosts(page, `**/api/items/${id}/comments`);
  await messageBox(page).fill("Lid fits");
  await messageBox(page).press("Enter");
  await expect.poll(hung.reached).toBe(true);
  hung.drop();
  let sent: Promise<unknown> = Promise.resolve();
  const { page: next, context } = await killAndReopen(page, `/ideas/${id}`, async (fresh) => {
    sent = posted(fresh, `/api/items/${id}/comments`);
  });
  await sent;
  expect(await bodies(next, id)).toEqual(["Lid fits"]);
  await expect(next.getByRole("list", { name: "Comments" }).getByText("Lid fits")).toHaveCount(1);
  await context.close();
});

test("the same words written again after a killed page, before the thread answers, are the one comment", async ({
  page,
}) => {
  const id = await idea(page, "Looked lost");
  await page.goto(`/ideas/${id}`);
  // It lands, its answer and its resend's are lost, and the page is killed while it waits to try again.
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await messageBox(page).fill("Done");
  await messageBox(page).press("Enter");
  await lost.landed(2);
  // The next visit's thread is slow: nothing shows the comment, so the person writes it again.
  let open = () => {};
  const { page: next, context } = await killAndReopen(page, `/ideas/${id}`, async (fresh) => {
    open = await slowGet(fresh, `**/api/items/${id}/comments`);
  });
  await messageBox(next).fill("Done");
  const resent = posted(next, `/api/items/${id}/comments`);
  await messageBox(next).press("Enter");
  await resent;
  const answered = fetched(next, `/api/items/${id}/comments`);
  open();
  await answered;
  expect(await bodies(next, id)).toEqual(["Done"]);
  await expect(next.getByRole("list", { name: "Comments" }).getByText("Done", { exact: true })).toHaveCount(1);
  await expect(messageBox(next)).toHaveValue("");
  await context.close();
});

test("a send that lands after the page came back from the back/forward cache leaves the box as it was", async ({
  page,
}) => {
  const id = await idea(page, "Back and forward");
  await page.goto(`/ideas/${id}`);
  // The first send and its resend fail; the next try goes through.
  const failing = await failPosts(page, `**/api/items/${id}/comments`);
  await messageBox(page).fill("Done");
  await messageBox(page).press("Enter");
  await expect.poll(() => failing.failed).toBe(2);
  failing.failing = false;
  const landed = posted(page, `/api/items/${id}/comments`);
  // While it waits, the person writes more, and the page goes into the back/forward cache and comes back.
  await messageBox(page).fill("Done with the brim");
  await page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
  });
  await landed;
  await expect(page.getByRole("list", { name: "Comments" }).getByText("Done", { exact: true })).toHaveCount(1);
  await expect(messageBox(page)).toHaveValue("Done with the brim");
  expect(await bodies(page, id)).toEqual(["Done"]);
});

async function openCommentMenu(page: Page, text: string) {
  await page.getByRole("list", { name: "Comments" }).getByText(text, { exact: true }).hover();
  await page.getByRole("button", { name: "Options for your comment" }).click();
}

test("a comment edited while its send went unanswered comes back with the edit, and sent again is the edited one", async ({
  page,
}) => {
  const id = await idea(page, "Edited on its way");
  await page.goto(`/ideas/${id}`);
  // Every send lands with the first words, and no answer comes back.
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await messageBox(page).fill("First words");
  await messageBox(page).press("Enter");
  await lost.landed(1);
  await openCommentMenu(page, "First words");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("textbox", { name: "Edit your comment" });
  await edit.fill("Second words");
  await edit.blur();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible({ timeout: 20_000 });
  await expect(messageBox(page)).toHaveValue("Second words");
  await lost.stop();
  await backOnline(page);
  const edited = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/api/comments/"));
  await messageBox(page).press("Enter");
  expect((await edited).ok()).toBe(true);
  expect(await bodies(page, id)).toEqual(["Second words"]);
});

test("a comment deleted while its send went unanswered doesn't come back, and is deleted once the thread shows it", async ({
  page,
}) => {
  const id = await idea(page, "Deleted on its way");
  await page.goto(`/ideas/${id}`);
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await messageBox(page).fill("Take me back");
  await messageBox(page).press("Enter");
  await lost.landed(1);
  await openCommentMenu(page, "Take me back");
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  // All three tries land, none is answered: as far as the page knows it was never sent. Its give-up has run once the
  // connection probe that the last lost answer started has answered.
  await lost.landed(6);
  await lost.stop();
  await backOnline(page);
  await expect(page.getByText("That may not have gone through").first()).toHaveCount(0);
  await expect(messageBox(page)).toHaveValue("");
  const gone = page.waitForResponse((r) => r.request().method() === "DELETE" && r.url().includes("/api/comments/"));
  await page.reload();
  expect((await gone).ok()).toBe(true);
  expect(await bodies(page, id)).toEqual([]);
  await expect(messageBox(page)).toHaveValue("");
});

test("another tab sends a comment this one couldn't, and its words don't come back here", async ({ page }) => {
  const id = await idea(page, "Two tabs");
  await page.goto(`/ideas/${id}`);
  const failing = await failPosts(page, `**/api/items/${id}/comments`);
  await messageBox(page).fill("From the first tab");
  await messageBox(page).press("Enter");
  await expect.poll(() => failing.failed).toBe(2);
  // The installed app and the browser share storage: the other one opens the thread and sends what is waiting.
  const other = await page.context().newPage();
  const sent = posted(other, `/api/items/${id}/comments`);
  await other.goto(`/ideas/${id}`);
  await sent;
  await expect(other.getByRole("list", { name: "Comments" }).getByText("From the first tab")).toHaveCount(1);
  // This tab's own tries keep failing until they give up: the comment was sent, so nothing goes back in the box.
  await expect.poll(() => failing.failed, { timeout: 20_000 }).toBe(6);
  await expect(page.getByText("That may not have gone through").first()).toHaveCount(0);
  await expect(messageBox(page)).toHaveValue("");
  await expect(messageBox(other)).toHaveValue("");
  expect(await bodies(page, id)).toEqual(["From the first tab"]);
  await other.close();
});

// --- the shopping list -----------------------------------------------------------------------------------------------

const addField = (page: Page) => page.getByRole("textbox", { name: "Add something to buy" });
const onList = async (page: Page, name: string) =>
  (
    (await (await page.request.get("/api/shopping-items")).json()) as { shoppingItems: Array<{ name: string }> }
  ).shoppingItems.filter((item) => item.name === name).length;
async function clearList(page: Page, ...names: string[]) {
  const { shoppingItems } = (await (await page.request.get("/api/shopping-items")).json()) as {
    shoppingItems: Array<{ id: string; name: string }>;
  };
  for (const { id } of shoppingItems.filter((item) => names.includes(item.name)))
    await page.request.delete(`/api/shopping-items/${id}`, { headers: headers(page) });
}

/** The POSTs adding `name` fail (no answer) once `fail()` is called: until then they wait. */
async function failAddLater(page: Page, name: string) {
  let fail = () => {};
  const gate = new Promise<void>((resolve) => {
    fail = resolve;
  });
  let failing = true;
  await page.route("**/api/shopping-items", async (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !failing || !(request.postData() ?? "").includes(name)) return route.fallback();
    await gate;
    await route.abort("connectionreset");
  });
  return {
    fail,
    stop: () => {
      failing = false;
    },
  };
}

test("a line that couldn't be added while something else was typed waits until the field is left empty", async ({
  page,
}) => {
  const glue = `Glue ${tag()}`;
  const nozzle = `Nozzle ${tag()}`;
  await page.goto("/shopping");
  const adds = await failAddLater(page, glue);
  await addField(page).fill(glue);
  await addField(page).press("Enter");
  await addField(page).fill(nozzle);
  const online = backOnline(page);
  adds.fail();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  // Where the words are: said under the field while it is busy, gone once they are back in it.
  await expect(page.getByRole("status").filter({ hasText: `${glue} goes back in the field` })).toBeVisible();
  // The words typed since stay as they are; emptying the field doesn't drop the waiting line into it mid-edit.
  await expect(addField(page)).toHaveValue(nozzle);
  await addField(page).fill("");
  await addField(page).pressSequentially("N");
  await expect(addField(page)).toHaveValue("N");
  await addField(page).fill(nozzle);
  adds.stop();
  await online;
  const added = posted(page, "/api/shopping-items");
  await addField(page).press("Enter");
  await added;
  // The person goes on typing the next line: nothing drops into the field they are typing in ("GluePTFE").
  await expect(addField(page)).toHaveValue("");
  await addField(page).pressSequentially("PTFE");
  await expect(addField(page)).toHaveValue("PTFE");
  await addField(page).fill("");
  // Left empty: the waiting line takes it.
  await addField(page).blur();
  await expect(addField(page)).toHaveValue(glue);
  await expect(page.getByText(`${glue} goes back in the field`)).toHaveCount(0);
  await addField(page).press("Enter");
  await expect.poll(() => onList(page, glue)).toBe(1);
  expect(await onList(page, nozzle)).toBe(1);
  await expect(addField(page)).toHaveValue("");
  await clearList(page, glue, nozzle);
});

test("a line that couldn't be added after the person left the list is in the field when they come back", async ({
  page,
}) => {
  const glue = `Glue ${tag()}`;
  await page.goto("/shopping");
  const adds = await failAddLater(page, glue);
  await addField(page).fill(glue);
  await addField(page).press("Enter");
  await page.getByRole("complementary").getByRole("link", { name: "Pantry" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Pantry" })).toBeVisible();
  adds.fail();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  adds.stop();
  const online = backOnline(page);
  await page.getByRole("complementary").getByRole("link", { name: "Shopping" }).click();
  await expect(addField(page)).toHaveValue(glue);
  await online;
  await addField(page).press("Enter");
  await expect.poll(() => onList(page, glue)).toBe(1);
  await clearList(page, glue);
});

test("a line back in the field leaves it when the list shows it landed, so Add can't make a second", async ({
  page,
}) => {
  const glue = `Glue ${tag()}`;
  await page.goto("/shopping");
  const lost = await loseAnswer(page, "**/api/shopping-items", {
    method: "POST",
    when: (request) => (request.postData() ?? "").includes(glue),
  });
  // The app asks for the list itself once its own send has landed (the change feed): that answer shows the line landed
  // and takes it out of the field. Held back, the list is first fetched when the test says the connection is back.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/api/shopping-items", async (route) => {
    if (route.request().method() === "GET") await held;
    await route.fallback();
  });
  await addField(page).fill(glue);
  await addField(page).press("Enter");
  await addField(page).blur();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  await expect(addField(page)).toHaveValue(glue);
  expect(await onList(page, glue)).toBe(1);
  await lost.stop();
  // The connection comes back and the list is fetched again: it has the line.
  await backOnline(page);
  const list = fetched(page, "/api/shopping-items");
  release();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await list;
  await expect(page.getByRole("checkbox", { name: `Bought: ${glue}` })).toBeVisible();
  await expect(addField(page)).toHaveValue("");
  expect(await onList(page, glue)).toBe(1);
  await clearList(page, glue);
});

test("a line whose add hung when the app was killed is added on the next visit, once", async ({ page }) => {
  const glue = `Glue ${tag()}`;
  await page.goto("/shopping");
  const hung = await hangPosts(page, "**/api/shopping-items");
  await addField(page).fill(glue);
  await addField(page).press("Enter");
  await expect.poll(hung.reached).toBe(true);
  hung.drop();
  let sent: Promise<unknown> = Promise.resolve();
  const { page: next, context } = await killAndReopen(page, "/shopping", async (fresh) => {
    sent = posted(fresh, "/api/shopping-items");
  });
  await sent;
  expect(await onList(next, glue)).toBe(1);
  await expect(next.getByRole("checkbox", { name: `Bought: ${glue}` })).toBeVisible();
  await expect(addField(next)).toHaveValue("");
  await clearList(next, glue);
  await context.close();
});

test("a line the server refused while something else was typed waits for the field too", async ({ page }) => {
  const glue = `Glue ${tag()}`;
  const nozzle = `Nozzle ${tag()}`;
  await page.goto("/shopping");
  let refuse = () => {};
  const gate = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  let refusing = true;
  await page.route("**/api/shopping-items", async (route) => {
    const request = route.request();
    if (request.method() !== "POST" || !refusing || !(request.postData() ?? "").includes(glue)) return route.fallback();
    await gate;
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
  await addField(page).fill(nozzle);
  refuse();
  await expect(page.getByText("The list is full.")).toBeVisible();
  await expect(addField(page)).toHaveValue(nozzle);
  refusing = false;
  const added = posted(page, "/api/shopping-items");
  await addField(page).press("Enter");
  await added;
  await expect(addField(page)).toHaveValue("");
  await addField(page).blur();
  await expect(addField(page)).toHaveValue(glue);
  await addField(page).press("Enter");
  await expect.poll(() => onList(page, glue)).toBe(1);
  await clearList(page, glue, nozzle);
});

test("a line taken off while its add went unanswered, its page killed, is taken off once the list shows it", async ({
  page,
}) => {
  const glue = `Glue ${tag()}`;
  await page.goto("/shopping");
  // The add lands and its answer is held: the delete waits for it, and the page is killed first.
  const held = await holdAnswer(page, "**/api/shopping-items", { method: "POST" });
  await addField(page).fill(glue);
  await addField(page).press("Enter");
  await held.landed;
  await page.getByRole("button", { name: glue, exact: true }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
  await expect(page.getByRole("checkbox", { name: `Bought: ${glue}` })).toHaveCount(0);
  let deleted: Promise<unknown> = Promise.resolve();
  const { page: next, context } = await killAndReopen(page, "/shopping", async (fresh) => {
    deleted = fresh.waitForResponse(
      (r) => r.request().method() === "DELETE" && r.url().includes("/api/shopping-items/"),
    );
  });
  await deleted;
  expect(await onList(next, glue)).toBe(0);
  await expect(next.getByRole("checkbox", { name: `Bought: ${glue}` })).toHaveCount(0);
  await expect(addField(next)).toHaveValue("");
  await context.close();
});

// --- the second round of cases (the review of PR 736) ---------------------------------------------------------------

/** The change feed answers with nothing: the screen hears of no landed send until it fetches the thread or list itself. */
const freezeFeed = (page: Page) =>
  page.route("**/api/changes*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), changes: [] } });
  });
const commentsOf = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/items/${id}/comments`)).json()) as { comments: { id: string; body: string }[] })
    .comments;

test("a line added again after the other person took it off is a new line, not a silent refusal", async ({ page }) => {
  const glue = `Glue ${tag()}`;
  await page.goto("/shopping");
  await freezeFeed(page);
  const lost = await loseAnswer(page, "**/api/shopping-items", {
    method: "POST",
    when: (request) => (request.postData() ?? "").includes(glue),
  });
  await addField(page).fill(glue);
  await addField(page).press("Enter");
  await addField(page).blur();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  await expect(addField(page)).toHaveValue(glue);
  // It had landed; the other person takes it off the list.
  const { shoppingItems } = (await (await page.request.get("/api/shopping-items")).json()) as {
    shoppingItems: Array<{ id: string; name: string }>;
  };
  const first = shoppingItems.find((item) => item.name === glue)?.id;
  expect(first).toBeTruthy();
  expect((await page.request.delete(`/api/shopping-items/${first}`, { headers: headers(page) })).ok()).toBe(true);
  await lost.stop();
  await backOnline(page);
  const added = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/api/shopping-items") && r.status() === 201,
  );
  await addField(page).focus();
  await addField(page).press("Enter");
  await added;
  await expect.poll(() => onList(page, glue)).toBe(1);
  await expect(page.getByRole("checkbox", { name: `Bought: ${glue}` })).toBeVisible();
  await expect(addField(page)).toHaveValue("");
  await clearList(page, glue);
});

test("a comment sent again after its author deleted it on another device is a new comment", async ({ page }) => {
  const id = await idea(page, "Deleted elsewhere");
  await page.goto(`/ideas/${id}`);
  await freezeFeed(page);
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await messageBox(page).fill("Say it again");
  await messageBox(page).press("Enter");
  await expect(page.getByText("That may not have gone through").first()).toBeVisible({ timeout: 20_000 });
  await expect(messageBox(page)).toHaveValue("Say it again");
  // It had landed: the laptop deletes it.
  const [landed] = await commentsOf(page, id);
  expect((await page.request.delete(`/api/comments/${landed?.id}`, { headers: headers(page) })).ok()).toBe(true);
  await lost.stop();
  await backOnline(page);
  const sent = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith(`/api/items/${id}/comments`) && r.status() === 201,
  );
  await messageBox(page).press("Enter");
  await sent;
  const now = await commentsOf(page, id);
  expect(now.map((c) => c.body)).toEqual(["Say it again"]);
  expect(now[0]?.id).not.toBe(landed?.id);
  await expect(messageBox(page)).toHaveValue("");
});

test("words sent again that find their comment edited on another device since take the newer words", async ({
  page,
}) => {
  const id = await idea(page, "Edited elsewhere");
  await page.goto(`/ideas/${id}`);
  await freezeFeed(page);
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await messageBox(page).fill("Phone words");
  await messageBox(page).press("Enter");
  await expect(page.getByText("That may not have gone through").first()).toBeVisible({ timeout: 20_000 });
  // It had landed: the laptop edits it. This page hears nothing of it (its thread's answer is slow).
  const [landed] = await commentsOf(page, id);
  expect(
    (
      await page.request.patch(`/api/comments/${landed?.id}`, {
        headers: headers(page),
        data: { body: "Laptop words" },
      })
    ).ok(),
  ).toBe(true);
  const release = await slowGet(page, `**/api/items/${id}/comments`);
  const patches: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH" && request.url().includes("/api/comments/")) patches.push(request.url());
  });
  await lost.stop();
  await backOnline(page);
  const sent = posted(page, `/api/items/${id}/comments`);
  await messageBox(page).press("Enter");
  await sent;
  // The newer words stand: shown, kept on the server, and the old ones neither sent over them nor put back.
  await expect(page.getByRole("list", { name: "Comments" }).getByText("Laptop words")).toBeVisible();
  expect(patches).toEqual([]);
  await expect(page.getByText("Your edit wasn't saved")).toHaveCount(0);
  await expect(messageBox(page)).toHaveValue("");
  release();
  expect((await commentsOf(page, id)).map((c) => c.body)).toEqual(["Laptop words"]);
});

test("words edited before their send landed stay the comment's when the thread shows it before they are sent", async ({
  page,
}) => {
  const id = await idea(page, "Edit, then refetch");
  await page.goto(`/ideas/${id}`);
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await messageBox(page).fill("First words");
  await messageBox(page).press("Enter");
  await lost.landed(1);
  await openCommentMenu(page, "First words");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = page.getByRole("textbox", { name: "Edit your comment" });
  await edit.fill("Second words");
  await edit.blur();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible({ timeout: 20_000 });
  await expect(messageBox(page)).toHaveValue("Second words");
  await lost.stop();
  // The thread is fetched again before the person does anything: it shows the comment with the first words.
  const edited = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/api/comments/"));
  await page.reload();
  expect((await edited).ok()).toBe(true);
  expect((await commentsOf(page, id)).map((c) => c.body)).toEqual(["Second words"]);
  await expect(page.getByRole("list", { name: "Comments" }).getByText("Second words")).toBeVisible();
  await expect(messageBox(page)).toHaveValue("");
});

test("on a shared device, the other person's same words are their own comment", async ({ page }) => {
  const id = await idea(page, "Shared device");
  await page.goto(`/ideas/${id}`);
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await messageBox(page).fill("Done");
  await messageBox(page).press("Enter");
  await lost.landed(2);
  // The first person's send is still unsettled on the device; the other person signs in on it.
  await signIn(page, SEED_USERS[1]);
  await lost.stop();
  const release = await slowGet(page, `**/api/items/${id}/comments`);
  await page.goto(`/ideas/${id}`);
  await messageBox(page).fill("Done");
  const sent = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith(`/api/items/${id}/comments`),
  );
  await messageBox(page).press("Enter");
  expect((await sent).status()).toBe(201);
  release();
  expect((await commentsOf(page, id)).map((c) => c.body)).toEqual(["Done", "Done"]);
});

test("an edit made on the device's copy of a thread, before it answers after a killed page, waits for the send", async ({
  page,
}) => {
  const id = await idea(page, "Restored copy");
  await page.goto(`/ideas/${id}`);
  const failing = await failPosts(page, `**/api/items/${id}/comments`);
  await messageBox(page).fill("Brim helped");
  await messageBox(page).press("Enter");
  await expect.poll(() => failing.failed).toBe(2);
  // The offline copy (IndexedDB) has the thread with it before the page is killed.
  await expect
    .poll(async () => JSON.stringify((await page.context().storageState({ indexedDB: true })).origins))
    .toContain("Brim helped");
  let open = () => {};
  const { page: next, context } = await killAndReopen(page, `/ideas/${id}`, async (fresh) => {
    open = await slowGet(fresh, `**/api/items/${id}/comments`);
  });
  // The thread drawn is the device's copy; the server hasn't answered yet. The person fixes a word.
  await expect(next.getByRole("list", { name: "Comments" }).getByText("Brim helped")).toBeVisible();
  await openCommentMenu(next, "Brim helped");
  await next.getByRole("button", { name: "Edit", exact: true }).click();
  const edit = next.getByRole("textbox", { name: "Edit your comment" });
  await edit.fill("Brim helped a lot");
  await edit.blur();
  const edited = next.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/api/comments/"));
  open();
  expect((await edited).ok()).toBe(true);
  expect((await commentsOf(next, id)).map((c) => c.body)).toEqual(["Brim helped a lot"]);
  await expect(next.getByText("Couldn't change that comment")).toHaveCount(0);
  await context.close();
});
