import { expect, type Page, test } from "@playwright/test";
import { holdAnswer, loseAnswer } from "./fixtures/answer-lost";
import { cacheHolds, clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case, part four: an idempotency key belongs to one action. Its own resend (a kept
 * tick sent after a reload) is answered from memory, and that old answer must not be shown over the other person's
 * newer change; a new action of the person's, even the same as one that lost its answers, is done again.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });
const tag = () => Math.random().toString(36).slice(2, 7);

test.beforeEach(async ({ page }) => {
  await signIn(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  // Ideas made here would stay in this worker's database for whichever spec runs next (keyboard-lists counts its inbox).
  await clearIdeas(page);
});

async function thing(page: Page) {
  const name = `Tick ${tag()}`;
  const id = crypto.randomUUID();
  const made = await page.request.post("/api/shopping-items", { headers: headers(page), data: { id, name } });
  expect(made.ok()).toBe(true);
  return { id, name };
}
const boughtOnServer = async (page: Page, id: string) =>
  (
    (await (await page.request.get("/api/shopping-items")).json()) as {
      shoppingItems: Array<{ id: string; boughtAt: number | null }>;
    }
  ).shoppingItems.find((item) => item.id === id)?.boughtAt !== null;
const theirTick = (page: Page, id: string, bought: boolean) =>
  page.request.patch(`/api/shopping-items/${id}`, { headers: headers(page), data: { bought } });

test("a tick whose page closed before its answer, sent again on the next visit, shows the other person's newer change", async ({
  page,
}) => {
  const { id, name } = await thing(page);
  await page.goto("/shopping");
  const box = page.getByRole("checkbox", { name: `Bought: ${name}` });
  const held = await holdAnswer(page, `**/api/shopping-items/${id}`, { method: "PATCH" });
  await box.click();
  await held.landed;
  // The page goes before the answer: the tick is kept on the device.
  await page.goto("about:blank");
  await held.lose();
  // The other person puts it back on the list afterwards.
  expect((await theirTick(page, id, false)).ok()).toBe(true);
  const replayed = page.waitForResponse(
    (response) => response.request().method() === "PATCH" && response.url().endsWith(`/api/shopping-items/${id}`),
  );
  await page.goto("/shopping");
  await replayed;
  await page.waitForTimeout(1500);
  expect(await boughtOnServer(page, id)).toBe(false);
  // The screen agrees with the server, not with the first answer.
  await expect(page.getByRole("checkbox", { name: `Bought: ${name}` })).not.toBeChecked();
});

test("a tick whose answers were all lost, ticked again after the other person unticked it, is done again", async ({
  page,
}) => {
  const { id, name } = await thing(page);
  await page.goto("/shopping");
  const box = page.getByRole("checkbox", { name: `Bought: ${name}` });
  const lost = await loseAnswer(page, `**/api/shopping-items/${id}`, { method: "PATCH" });
  await box.click();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  expect(await boughtOnServer(page, id)).toBe(true);
  await lost.stop();
  expect((await theirTick(page, id, false)).ok()).toBe(true);
  // The connection is back (the probe), and the screen shows it on the list: the person ticks it, now.
  await page
    .waitForResponse((response) => response.url().endsWith("/api/health") && response.ok(), { timeout: 12_000 })
    .catch(() => undefined);
  await expect(box).not.toBeChecked();
  await box.click();
  await expect.poll(() => boughtOnServer(page, id)).toBe(true);
});

test("a comment that landed while its page closed: the same words written later are a new comment", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Twice Done", note: "" } });
  await page.goto(`/ideas/${id}`);
  const field = page.getByRole("textbox", { name: /Say something to/ });
  const held = await holdAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await field.fill("Done");
  await field.press("Enter");
  await held.landed;
  await page.goto("about:blank");
  await held.lose();
  // The thread's own answer is what says it landed: until it comes, the thread shows the unsettled send, and the same
  // words typed then are that send again (decision 0083), not a later comment.
  const answered = page.waitForResponse(
    (response) => response.url().endsWith(`/api/items/${id}/comments`) && response.request().method() === "GET",
  );
  await page.goto(`/ideas/${id}`);
  await answered;
  // The thread shows it: it landed.
  await expect(page.getByRole("list", { name: "Comments" }).getByText("Done", { exact: true })).toHaveCount(1);
  // Later the same person writes the same word again: a second comment, not the first one's id.
  await expect(field).toHaveValue("");
  await field.fill("Done");
  await field.press("Enter");
  const comments = async () =>
    ((await (await page.request.get(`/api/items/${id}/comments`)).json()) as { comments: unknown[] }).comments.length;
  await expect.poll(comments).toBe(2);
  await page.request.delete(`/api/items/${id}`, { headers: headers(page) });
});

test("a line added while its page closed, bought, then added again is a new thing to buy", async ({ page }) => {
  const name = `PLA black ${tag()}`;
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  const held = await holdAnswer(page, "**/api/shopping-items", { method: "POST" });
  await field.fill(name);
  await field.press("Enter");
  await held.landed;
  await page.goto("about:blank");
  await held.lose();
  await page.goto("/shopping");
  const box = page.getByRole("checkbox", { name: `Bought: ${name}` });
  await expect(box).toBeVisible();
  await box.click();
  await expect(box).toBeChecked();
  await field.fill(name);
  await field.press("Enter");
  const rows = async () =>
    (
      (await (await page.request.get("/api/shopping-items")).json()) as {
        shoppingItems: Array<{ name: string; boughtAt: number | null }>;
      }
    ).shoppingItems.filter((item) => item.name === name);
  await expect
    .poll(async () => (await rows()).map((row) => (row.boughtAt === null ? "to buy" : "bought")).sort())
    .toEqual(["bought", "to buy"]);
});

test("a title typed back to the old one after a lost answer is saved, and a later edit isn't swallowed", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Start", note: "" } });
  await page.goto(`/ideas/${id}`);
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toHaveValue("Start");
  const titleOf = async () =>
    ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: { title: string | null } }).item.title;
  // The change feed doesn't get through while the connection is bad: the field hears nothing of the landed send.
  await page.route("**/api/changes*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), changes: [] } });
  });
  const lost = await loseAnswer(page, `**/api/items/${id}`, { method: "PATCH" });
  await title.fill("Mine");
  // The send and its own resend both land, and both answers are lost: the save has failed, as far as the page knows.
  await lost.landed(2);
  await page.waitForTimeout(300);
  // Typed back before any answer came: the server has "Mine" though, so "Start" must go.
  await title.fill("Start");
  await lost.stop();
  await expect.poll(titleOf, { timeout: 20_000 }).toBe("Start");
  await page.unroute("**/api/changes*");
  // The other person names it, and later this person types the first edit again: it is saved.
  expect(
    (await page.request.patch(`/api/items/${id}`, { headers: headers(page), data: { title: "Theirs" } })).ok(),
  ).toBe(true);
  await expect(title).toHaveValue("Theirs", { timeout: 20_000 });
  await title.fill("Mine");
  await expect.poll(titleOf, { timeout: 20_000 }).toBe("Mine");
  await page.request.delete(`/api/items/${id}`, { headers: headers(page) });
});

test("a draft that holds a landed comment's words among others keeps them when the thread shows it", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Kept draft", note: "" } });
  await page.goto(`/ideas/${id}`);
  const field = page.getByRole("textbox", { name: /Say something to/ });
  const held = await holdAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await field.fill("Done");
  await field.press("Enter");
  await held.landed;
  await page.goto("about:blank");
  await held.lose();
  // The words went back into the box as the page closed; the person makes them a longer message elsewhere (a tab).
  await page.goto(`/ideas/${id}`);
  await page.evaluate((key) => localStorage.setItem(key, "Done and dusted"), `spaghetti.comment-draft.${id}`);
  await page.reload();
  await expect(page.getByRole("list", { name: "Comments" }).getByText("Done", { exact: true })).toHaveCount(1);
  await page.waitForTimeout(800);
  await expect(field).toHaveValue("Done and dusted");
  await page.request.delete(`/api/items/${id}`, { headers: headers(page) });
});

/** The GET of `url` waits for `release()`: the page draws what it has kept on the device, and the server's answer is slow. */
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
const commentCount = async (page: Page, id: string) =>
  ((await (await page.request.get(`/api/items/${id}/comments`)).json()) as { comments: unknown[] }).comments.length;

test("words that came back after a lost answer, sent again after a reload while the thread is slow, are one comment", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Back again", note: "" } });
  await page.goto(`/ideas/${id}`);
  const field = page.getByRole("textbox", { name: /Say something to/ });
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await field.fill("Done");
  await field.press("Enter");
  await expect(page.getByText("That may not have gone through").first()).toBeVisible({ timeout: 20_000 });
  await expect(field).toHaveValue("Done");
  expect(await commentCount(page, id)).toBe(1);
  await lost.stop();
  const release = await slowGet(page, `**/api/items/${id}/comments`);
  await page.reload();
  await expect(field).toHaveValue("Done");
  await field.press("Enter");
  release();
  await expect(field).toHaveValue("");
  await page.waitForTimeout(1500);
  expect(await commentCount(page, id)).toBe(1);
  await page.request.delete(`/api/items/${id}`, { headers: headers(page) });
});

test("words typed fresh stay in the box when the thread's answer shows an earlier send of them", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Fresh words", note: "" } });
  await page.goto(`/ideas/${id}`);
  const field = page.getByRole("textbox", { name: /Say something to/ });
  const held = await holdAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await field.fill("Done");
  await field.press("Enter");
  await held.landed;
  await page.goto("about:blank");
  await held.lose();
  const release = await slowGet(page, `**/api/items/${id}/comments`);
  await page.goto(`/ideas/${id}`);
  await expect(field).toBeVisible();
  await field.fill("Done");
  const answered = page.waitForResponse(
    (r) => r.url().endsWith(`/api/items/${id}/comments`) && r.request().method() === "GET",
  );
  release();
  await answered;
  await page.waitForTimeout(500);
  await expect(field).toHaveValue("Done");
  await field.press("Enter");
  await expect.poll(() => commentCount(page, id)).toBe(2);
  await page.request.delete(`/api/items/${id}`, { headers: headers(page) });
});

test("a line typed again in a later visit, before the list answers, is the same line (it looked lost)", async ({
  page,
}) => {
  const name = `PLA black ${tag()}`;
  const onList = async () =>
    (
      (await (await page.request.get("/api/shopping-items")).json()) as { shoppingItems: Array<{ name: string }> }
    ).shoppingItems.filter((item) => item.name === name).length;
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  const held = await holdAnswer(page, "**/api/shopping-items", { method: "POST" });
  await field.fill(name);
  await field.press("Enter");
  await held.landed;
  await page.goto("about:blank");
  await held.lose();
  const release = await slowGet(page, "**/api/shopping-items");
  await page.goto("/shopping");
  await expect(field).toBeVisible();
  await field.fill(name);
  const sent = page.waitForResponse((r) => r.request().method() === "POST" && r.url().endsWith("/api/shopping-items"));
  const answered = page.waitForResponse(
    (r) => r.request().method() === "GET" && r.url().endsWith("/api/shopping-items"),
  );
  await field.press("Enter");
  await sent;
  release();
  await answered;
  // The earlier add landed: the list has it once, and the page doesn't send it a second time.
  expect(await onList()).toBe(1);
  await expect(page.getByRole("checkbox", { name: `Bought: ${name}` })).toHaveCount(1);
  for (const { id } of (
    (await (await page.request.get("/api/shopping-items")).json()) as {
      shoppingItems: Array<{ id: string; name: string }>;
    }
  ).shoppingItems.filter((item) => item.name === name))
    await page.request.delete(`/api/shopping-items/${id}`, { headers: headers(page) });
});

/** A line whose page went before its answer came, on the list again from the device's copy: the list's own answer is held. */
async function lineFromAPageThatWent(page: Page, name: string) {
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  const held = await holdAnswer(page, "**/api/shopping-items", { method: "POST" });
  await field.fill(name);
  await field.press("Enter");
  await held.landed;
  await expect.poll(() => cacheHolds(page, name)).toBe(true);
  await page.goto("about:blank");
  await held.lose();
  const release = await slowGet(page, "**/api/shopping-items");
  await page.goto("/shopping");
  const box = page.getByRole("checkbox", { name: `Bought: ${name}` });
  await expect(box).toBeVisible();
  return { field, box, release };
}
const linesOf = async (page: Page, words: string) =>
  (
    (await (await page.request.get("/api/shopping-items")).json()) as {
      shoppingItems: Array<{ name: string; boughtAt: number | null }>;
    }
  ).shoppingItems
    .filter((item) => item.name.includes(words))
    .map((item) => `${item.name}: ${item.boughtAt === null ? "to buy" : "bought"}`)
    .sort();

test("a line ticked off before the list answers, then added again, is a new thing to buy", async ({ page }) => {
  const name = `PETG red ${tag()}`;
  const { field, box, release } = await lineFromAPageThatWent(page, name);
  await box.click();
  await expect(page.getByRole("list", { name: "Bought" }).getByText(name)).toBeVisible();
  await field.fill(name);
  await field.press("Enter");
  // On the list at once, while nothing has answered.
  await expect(page.getByRole("list", { name: "To buy" }).getByText(name)).toBeVisible();
  await expect.poll(() => linesOf(page, name)).toEqual([`${name}: bought`, `${name}: to buy`]);
  release();
  await expect(page.getByRole("list", { name: "To buy" }).getByText(name)).toHaveCount(1);
});

test("a line added again in the moment its old one is ticked, before the list answers, is a new thing to buy", async ({
  page,
}) => {
  const name = `PETG blue ${tag()}`;
  const { field, box } = await lineFromAPageThatWent(page, name);
  // The words are in the field already: the tick and Enter come within the tick's short pause.
  await field.fill(name);
  await box.evaluate((tick: HTMLElement) => {
    tick.click();
    document.querySelector<HTMLInputElement>('input[aria-label="Add something to buy"]')?.form?.requestSubmit();
  });
  await expect(field).toHaveValue("");
  await expect.poll(() => linesOf(page, name)).toEqual([`${name}: bought`, `${name}: to buy`]);
});

test("a line renamed before the list answers, then its first words added again, is a new thing to buy", async ({
  page,
}) => {
  const words = tag();
  const name = `Nozzle 0.4 ${words}`;
  const { field } = await lineFromAPageThatWent(page, name);
  await page.getByRole("button", { name, exact: true }).click();
  await page.getByRole("dialog").getByRole("textbox", { name: "Name" }).fill(`Nozzle 0.6 ${words}`);
  await expect.poll(() => linesOf(page, words)).toEqual([`Nozzle 0.6 ${words}: to buy`]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await field.fill(name);
  await field.press("Enter");
  await expect.poll(() => linesOf(page, words)).toEqual([`Nozzle 0.4 ${words}: to buy`, `Nozzle 0.6 ${words}: to buy`]);
});

test("a line added again with a link before the list answers keeps its link", async ({ page }) => {
  const name = `Hotend ${tag()}`;
  const { field } = await lineFromAPageThatWent(page, name);
  const link = "https://example.com/hotend";
  await field.fill(`${name} ${link}`);
  await field.press("Enter");
  const links = async () =>
    (
      (await (await page.request.get("/api/shopping-items")).json()) as {
        shoppingItems: Array<{ name: string; link: string | null }>;
      }
    ).shoppingItems
      .filter((item) => item.name === name)
      .map((item) => item.link ?? "none")
      .sort();
  await expect.poll(links).toEqual([link, "none"]);
});

test("a comment edited before the thread answers, then its first words written again, is a new comment", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Edited early", note: "" } });
  await page.goto(`/ideas/${id}`);
  const field = page.getByRole("textbox", { name: /Say something to/ });
  const held = await holdAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await field.fill("Done");
  await field.press("Enter");
  await held.landed;
  await expect.poll(() => cacheHolds(page, '"body":"Done"')).toBe(true);
  await page.goto("about:blank");
  await held.lose();
  const release = await slowGet(page, `**/api/items/${id}/comments`);
  await page.goto(`/ideas/${id}`);
  const thread = page.getByRole("list", { name: "Comments" });
  await thread.getByText("Done", { exact: true }).hover();
  await page.getByRole("button", { name: "Options for your comment" }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await page.getByRole("textbox", { name: "Edit your comment" }).fill("Done and dusted");
  await page.getByRole("textbox", { name: "Edit your comment" }).press("Enter");
  await expect(thread.getByText("Done and dusted(edited)", { exact: true })).toBeVisible();
  await field.fill("Done");
  await field.press("Enter");
  await expect(thread.getByText("Done", { exact: true })).toHaveCount(1);
  release();
  const bodies = async () =>
    (
      (await (await page.request.get(`/api/items/${id}/comments`)).json()) as { comments: Array<{ body: string }> }
    ).comments
      .map((comment) => comment.body)
      .sort();
  await expect.poll(bodies).toEqual(["Done", "Done and dusted"]);
  await page.request.delete(`/api/items/${id}`, { headers: headers(page) });
});
