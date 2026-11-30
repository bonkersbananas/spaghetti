import { expect, type Page, test } from "@playwright/test";
import { holdAnswer, loseAnswer } from "./fixtures/answer-lost";
import { signIn } from "./helpers";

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
  await expect(page.getByText("Couldn't save that")).toBeVisible();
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
  await page.goto(`/ideas/${id}`);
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

/** A comment's page was killed on its send, which landed: the next visit has its words back in the box, the thread slow. */
async function killedOnLandedSend(page: Page, title: string, words: string) {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title, note: "" } });
  await page.goto(`/ideas/${id}`);
  const field = page.getByRole("textbox", { name: /Say something to/ });
  const held = await holdAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  await field.fill(words);
  await field.press("Enter");
  await held.landed;
  await page.goto("about:blank");
  await held.lose();
  const release = await slowGet(page, `**/api/items/${id}/comments`);
  await page.goto(`/ideas/${id}`);
  return { id, field, release };
}

test("a killed page's words are back in the box, and the thread showing them takes only them out", async ({ page }) => {
  const { id, field, release } = await killedOnLandedSend(page, "Kept draft", "Done");
  await expect(field).toHaveValue("Done");
  // Typed on after them while the thread is slow: they leave when it shows them, the rest stays.
  await field.fill("Done\nthanks");
  release();
  await expect(field).toHaveValue("thanks");
  await page.request.delete(`/api/items/${id}`, { headers: headers(page) });
});

test("a killed page's words made into a longer message stay when the thread shows them", async ({ page }) => {
  const { id, field, release } = await killedOnLandedSend(page, "Kept longer", "Done");
  await expect(field).toHaveValue("Done");
  await field.fill("Done and dusted");
  release();
  await page.waitForTimeout(800);
  await expect(field).toHaveValue("Done and dusted");
  await page.request.delete(`/api/items/${id}`, { headers: headers(page) });
});

test("a killed page's words sent again from the box before the thread answers are one comment", async ({ page }) => {
  const { id, field, release } = await killedOnLandedSend(page, "Killed resend", "Done");
  await expect(field).toHaveValue("Done");
  await field.press("Enter");
  release();
  await expect(field).toHaveValue("");
  await page.waitForTimeout(1500);
  expect(await commentCount(page, id)).toBe(1);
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
  await expect(page.getByText("Couldn't send that")).toBeVisible({ timeout: 20_000 });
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

test("a line whose add was killed with the page is back in the field, and sent again it is one line", async ({
  page,
}) => {
  const name = `PLA white ${tag()}`;
  const onList = async () =>
    (
      (await (await page.request.get("/api/shopping-items")).json()) as {
        shoppingItems: Array<{ id: string; name: string }>;
      }
    ).shoppingItems.filter((item) => item.name === name);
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
  await expect(field).toHaveValue(name);
  await field.press("Enter");
  release();
  await expect(field).toHaveValue("");
  await page.waitForTimeout(1500);
  expect(await onList()).toHaveLength(1);
  for (const { id } of await onList())
    await page.request.delete(`/api/shopping-items/${id}`, { headers: headers(page) });
});

test("a failed add comes back into the field, and once the list shows it landed the field is empty", async ({
  page,
}) => {
  const name = `PLA grey ${tag()}`;
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  const lost = await loseAnswer(page, "**/api/shopping-items", { method: "POST" });
  await field.fill(name);
  await field.press("Enter");
  await expect(page.getByText("Couldn't add that").first()).toBeVisible({ timeout: 20_000 });
  await expect(field).toHaveValue(name);
  await lost.stop();
  await page
    .waitForResponse((r) => r.url().endsWith("/api/health") && r.ok(), { timeout: 12_000 })
    .catch(() => undefined);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.reload();
  await expect(page.getByText(name)).toHaveCount(1);
  await expect(field).toHaveValue("");
  const { shoppingItems } = (await (await page.request.get("/api/shopping-items")).json()) as {
    shoppingItems: Array<{ id: string; name: string }>;
  };
  for (const item of shoppingItems.filter((i) => i.name === name))
    await page.request.delete(`/api/shopping-items/${item.id}`, { headers: headers(page) });
});

test("a failed add is kept when the field was typed in meanwhile, and comes back once it is free", async ({ page }) => {
  const first = `Glue ${tag()}`;
  const second = `Tape ${tag()}`;
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  let refused = 0;
  await page.route("**/api/shopping-items", async (route) => {
    const request = route.request();
    if (request.method() === "POST" && request.postData()?.includes(first) && refused < 2) {
      refused++;
      return route.abort("connectionreset");
    }
    await route.fallback();
  });
  await field.fill(first);
  await field.press("Enter");
  await field.fill(second);
  await expect(page.getByText("Couldn't add that").first()).toBeVisible({ timeout: 20_000 });
  await expect(field).toHaveValue(second);
  // A failed answer makes the app offline for a moment: wait for the probe that finds it back.
  await page.unroute("**/api/shopping-items");
  await page
    .waitForResponse((r) => r.url().endsWith("/api/health") && r.ok(), { timeout: 12_000 })
    .catch(() => undefined);
  await expect(page.getByText(/^Offline\./)).toHaveCount(0);
  await field.press("Enter");
  await expect(field).toHaveValue(first);
  await field.press("Enter");
  await expect(field).toHaveValue("");
  const names = async () =>
    (
      (await (await page.request.get("/api/shopping-items")).json()) as {
        shoppingItems: Array<{ id: string; name: string }>;
      }
    ).shoppingItems.filter((i) => i.name === first || i.name === second);
  await expect.poll(async () => (await names()).length).toBe(2);
  for (const { id } of await names())
    await page.request.delete(`/api/shopping-items/${id}`, { headers: headers(page) });
});
