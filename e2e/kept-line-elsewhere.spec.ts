import { expect, type Page, test } from "@playwright/test";
import { holdAnswer, loseAnswer } from "./fixtures/answer-lost";
import { cacheHolds, clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case, when what a page left unanswered became something else where this device can't see
 * it (decision 0083): the other person ticked the line off, or renamed it, or the comment was edited on another device.
 * The same words again are asked for again. The server's answer is the one that knows.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });
const tag = () => Math.random().toString(36).slice(2, 7);
const LIST = "**/api/shopping-items";

test.beforeEach(async ({ page, isMobile }) => {
  test.skip(isMobile, "The same code on both: once is enough");
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await page.goto("/ideas");
  await clearIdeas(page);
  for (const { id } of await lines(page))
    await page.request.delete(`/api/shopping-items/${id}`, { headers: headers(page) });
});

type Line = { id: string; name: string; link: string | null; boughtAt: number | null };
const lines = async (page: Page) =>
  ((await (await page.request.get("/api/shopping-items")).json()) as { shoppingItems: Line[] }).shoppingItems;
const said = async (page: Page, words: string) =>
  (await lines(page))
    .filter((line) => line.name.includes(words))
    .map((line) => `${line.name}: ${line.boughtAt === null ? "to buy" : "bought"}`)
    .sort();
const field = (page: Page) => page.getByRole("textbox", { name: "Add something to buy" });
const row = (page: Page, list: "To buy" | "Bought", name: string) =>
  page.getByRole("list", { name: list }).getByRole("button", { name, exact: true });
const add = async (page: Page, words: string) => {
  await field(page).fill(words);
  await field(page).press("Enter");
};

/** Every GET of the list or thread waits until it is let go. */
async function holdReads(page: Page, url: string) {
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

/** Adds a line that lands, and leaves the page before its answer comes. */
async function leftUnanswered(page: Page, name: string) {
  await page.goto("/shopping");
  const held = await holdAnswer(page, LIST, { method: "POST" });
  await add(page, name);
  await held.landed;
  await expect.poll(() => cacheHolds(page, name)).toBe(true);
  await page.goto("about:blank");
  await held.lose();
}

for (const [what, change, after] of [
  ["ticked off", { bought: true }, "bought"],
  ["renamed", { name: "Something else" }, "to buy"],
] as const)
  test(`a line the other person ${what} before the list answers, added again, is a new thing to buy`, async ({
    page,
  }) => {
    const id = tag();
    const name = `PLA black ${id}`;
    await leftUnanswered(page, name);
    await page.goto("/ideas");
    const mine = (await lines(page)).find((line) => line.name === name);
    const changed = await page.request.patch(`/api/shopping-items/${mine?.id}`, {
      headers: headers(page),
      data: "name" in change ? { name: `Something else ${id}` } : change,
    });
    expect(changed.ok()).toBe(true);
    const release = await holdReads(page, LIST);
    await page.goto("/shopping");
    await add(page, name);
    const old = "name" in change ? `Something else ${id}` : name;
    await expect.poll(() => said(page, id)).toEqual([`${name}: to buy`, `${old}: ${after}`].sort());
    release();
    await expect(row(page, "To buy", name)).toHaveCount(1);
    await expect(row(page, after === "bought" ? "Bought" : "To buy", old)).toHaveCount(1);
  });

test("a line bought elsewhere that this device no longer has a copy of, added again, is a new thing to buy", async ({
  page,
}) => {
  const name = `PLA white ${tag()}`;
  await leftUnanswered(page, name);
  await page.goto("/ideas");
  const mine = (await lines(page)).find((line) => line.name === name);
  await page.request.patch(`/api/shopping-items/${mine?.id}`, { headers: headers(page), data: { bought: true } });
  // As after a deploy: the saved copy of the lists is another build's, and dropped. The kept sends stay.
  await page.goto("/sign-in");
  await page.goto("about:blank");
  const release = await holdReads(page, LIST);
  await page.addInitScript(() => indexedDB.deleteDatabase("spaghetti-cache"));
  await page.goto("/shopping");
  await add(page, name);
  await expect.poll(() => said(page, name)).toEqual([`${name}: bought`, `${name}: to buy`]);
  release();
  await expect(row(page, "To buy", name)).toHaveCount(1);
});

test("a line ticked off just before a reload, then added again before the list answers, is a new thing to buy", async ({
  page,
}) => {
  const name = `Glue ${tag()}`;
  await leftUnanswered(page, name);
  const release = await holdReads(page, LIST);
  await page.goto("/shopping");
  // The tick's own send never gets there: it waits on the device.
  const lost = "**/api/shopping-items/*";
  await page.route(lost, (route) => (route.request().method() === "PATCH" ? route.abort() : route.fallback()));
  await page.getByRole("checkbox", { name: `Bought: ${name}` }).evaluate((box: HTMLElement) => {
    box.click();
    location.reload();
  });
  await page.waitForEvent("load");
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("spaghetti:unsent:shopping-ticks") ?? ""))
    .toContain("true");
  await page.unroute(lost);
  await add(page, name);
  await expect(field(page)).toHaveValue("");
  release();
  await expect.poll(() => said(page, name)).toEqual([`${name}: bought`, `${name}: to buy`]);
});

for (const first of ["the tick", "the list"] as const)
  test(`a line that never went, ticked off and added again, comes back bought, not twice to buy (${first} answers first)`, async ({
    page,
  }) => {
    const id = tag();
    const [ahead, name] = [`Ahead ${id}`, `Nozzle ${id}`];
    await page.goto("/shopping");
    const held = await holdAnswer(page, LIST, { method: "POST" });
    await add(page, ahead);
    await held.landed;
    // It waits for the one ahead: the page goes before it was ever sent.
    await add(page, name);
    await expect(row(page, "To buy", name)).toBeVisible();
    await expect.poll(() => cacheHolds(page, name)).toBe(true);
    await page.goto("about:blank");
    await held.lose();
    const release = await holdReads(page, LIST);
    let letTick = () => {};
    const gate = new Promise<void>((resolve) => {
      letTick = resolve;
    });
    await page.route("**/api/shopping-items/*", async (route) => {
      if (route.request().method() === "PATCH" && first === "the list") await gate;
      await route.fallback();
    });
    await page.goto("/shopping");
    const ticked = page.waitForRequest((r) => r.method() === "PATCH");
    const refused = page.waitForResponse((r) => r.request().method() === "PATCH");
    await page.getByRole("checkbox", { name: `Bought: ${name}` }).click();
    await ticked;
    if (first === "the tick") expect((await refused).status()).toBe(404);
    await add(page, name);
    await expect(row(page, "To buy", name)).toHaveCount(1);
    release();
    if (first === "the list") await expect.poll(async () => (await said(page, name)).length).toBe(2);
    letTick();
    await expect.poll(() => said(page, name)).toEqual([`${name}: bought`, `${name}: to buy`]);
    await expect(row(page, "Bought", name)).toHaveCount(1);
    await expect(row(page, "To buy", name)).toHaveCount(1);
  });

test("a line that never went, ticked off and back before the tick's refusal comes, stays to buy", async ({ page }) => {
  const id = tag();
  const [ahead, name] = [`Ahead ${id}`, `Nozzle ${id}`];
  await page.goto("/shopping");
  const held = await holdAnswer(page, LIST, { method: "POST" });
  await add(page, ahead);
  await held.landed;
  await add(page, name);
  await expect(row(page, "To buy", name)).toBeVisible();
  await expect.poll(() => cacheHolds(page, name)).toBe(true);
  await page.goto("about:blank");
  await held.lose();
  const release = await holdReads(page, LIST);
  // The tick gets there before the line does: refused, and the refusal is slow to come back.
  const tick = await holdAnswer(page, "**/api/shopping-items/*", { method: "PATCH" });
  await page.goto("/shopping");
  const box = page.getByRole("checkbox", { name: `Bought: ${name}` });
  await box.click();
  await tick.landed;
  release();
  await expect.poll(() => said(page, name)).toEqual([`${name}: to buy`]);
  await expect(row(page, "Bought", name)).toBeVisible();
  const unticked = page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok());
  await box.click();
  await unticked;
  await tick.release();
  await page.waitForTimeout(800);
  expect(await said(page, name)).toEqual([`${name}: to buy`]);
  await expect(row(page, "To buy", name)).toHaveCount(1);
});

test("a comment edited on another device before the thread answers, its first words written again, is a new comment", async ({
  page,
}) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Edited there", note: "" } });
  const url = `**/api/items/${id}/comments`;
  const box = page.getByRole("textbox", { name: /Say something to/ });
  const bodies = async () =>
    (
      (await (await page.request.get(`/api/items/${id}/comments`)).json()) as {
        comments: Array<{ id: string; body: string }>;
      }
    ).comments;
  await page.goto(`/ideas/${id}`);
  const held = await holdAnswer(page, url, { method: "POST" });
  await box.fill("Done");
  await box.press("Enter");
  await held.landed;
  await page.goto("about:blank");
  await held.lose();
  await page.goto("/ideas");
  const [landed] = await bodies();
  await page.request.patch(`/api/comments/${landed?.id}`, { headers: headers(page), data: { body: "Done at last" } });
  const release = await holdReads(page, url);
  await page.goto(`/ideas/${id}`);
  await box.fill("Done");
  await box.press("Enter");
  await expect.poll(async () => (await bodies()).map((one) => one.body)).toEqual(["Done at last", "Done"]);
  release();
  await expect(page.getByRole("list", { name: "Comments" }).getByText("Done", { exact: true })).toHaveCount(1);
});

async function spool(page: Page) {
  const id = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers: headers(page),
    data: { id, material: "PLA", colorName: "Scale", tareGrams: 250 },
  });
  const weigh = (gramsLeft: number) =>
    page.request.post(`/api/spools/${id}/weighings`, {
      headers: headers(page),
      data: { id: crypto.randomUUID(), gramsLeft },
    });
  await weigh(900);
  const gramsLeft = async () =>
    (
      (await (await page.request.get("/api/spools")).json()) as { spools: Array<{ id: string; gramsLeft: number }> }
    ).spools.find((one) => one.id === id)?.gramsLeft;
  const onScale = async (grams: string) => {
    await page.getByRole("button", { name: "Weigh it" }).click();
    const sheet = page.getByRole("dialog", { name: "Weigh it" });
    await sheet.getByLabel("On the scale").fill(grams);
    await sheet.getByLabel("The empty spool weighs").fill("250");
    await sheet.getByRole("button", { name: "Save weighing" }).click();
    await expect(sheet).toHaveCount(0);
  };
  const remove = () => page.request.delete(`/api/spools/${id}`, { headers: headers(page) });
  return { id, weigh, gramsLeft, onScale, remove };
}

test("a weighing whose answer was lost, made again after the other person's, is a new one", async ({ page }) => {
  const { id, weigh, gramsLeft, onScale, remove } = await spool(page);
  await page.goto(`/pantry/${id}`);
  const lost = await loseAnswer(page, `**/api/spools/${id}/weighings`, { method: "POST" });
  await onScale("700");
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  await lost.stop();
  await page
    .waitForResponse((r) => r.url().endsWith("/api/health") && r.ok(), { timeout: 12_000 })
    .catch(() => undefined);
  await expect(page.getByText(/^Offline\./)).toHaveCount(0);
  await weigh(350);
  expect(await gramsLeft()).toBe(350);
  await onScale("700");
  await expect(page.getByText("Weighed: about 450 g")).toBeVisible();
  await expect.poll(gramsLeft).toBe(450);
  await remove();
});

test("a weighing that fails after a newer one was saved leaves the newer grams on screen", async ({ page }) => {
  const { id, gramsLeft, onScale, remove } = await spool(page);
  await page.goto(`/pantry/${id}`);
  const left = page.locator("[aria-labelledby=grams-left]");
  await expect(left).toContainText("900");
  let refuse = () => {};
  const gate = new Promise<void>((resolve) => {
    refuse = resolve;
  });
  let first = true;
  await page.route(`**/api/spools/${id}/weighings`, async (route) => {
    if (!first) return route.fallback();
    first = false;
    await gate;
    await route.fulfill({ status: 400, json: { error: { code: "invalid", message: "That couldn't be read." } } });
  });
  await onScale("700");
  await onScale("600");
  await expect(page.getByText("Weighed: about 350 g")).toBeVisible();
  // Nothing read again from here on: what is on screen is what the app put there.
  await page.route("**/api/spools", (route) => (route.request().method() === "GET" ? undefined : route.fallback()));
  refuse();
  await expect(page.getByText("Couldn't save the weighing")).toBeVisible();
  // (The history under it still says 900.)
  await page.waitForTimeout(300);
  await expect(left.locator(".text-display")).toHaveText(/350/);
  expect(await gramsLeft()).toBe(350);
  await remove();
});

test("a weight typed into the open sheet stays when the empty spool's weight arrives from elsewhere", async ({
  page,
}) => {
  const { id, remove } = await spool(page);
  const emptySpool = (tareGrams: number) =>
    page.request.put(`/api/spools/${id}/weight`, { headers: headers(page), data: { tareGrams } });
  await page.goto(`/pantry/${id}`);
  await page.getByRole("button", { name: "Weigh it" }).click();
  const sheet = page.getByRole("dialog", { name: "Weigh it" });
  const [scale, tare] = [sheet.getByLabel("On the scale"), sheet.getByLabel("The empty spool weighs")];
  await expect(tare).toHaveValue("250");
  await scale.fill("700");
  expect((await emptySpool(210)).ok()).toBe(true);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  // The empty spool's weight follows while nobody has touched it; what was typed stays.
  await expect(tare).toHaveValue("210", { timeout: 15_000 });
  await expect(scale).toHaveValue("700");
  // Typed by hand, it stays too.
  await tare.fill("230");
  await emptySpool(190);
  const fetched = page.waitForResponse((r) => r.url().endsWith("/api/spools") && r.request().method() === "GET");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await fetched;
  await page.waitForTimeout(500);
  await expect(tare).toHaveValue("230");
  await expect(scale).toHaveValue("700");
  await remove();
});
