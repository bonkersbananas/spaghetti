import { expect, type Page, test } from "@playwright/test";
import { loseAnswer } from "./fixtures/answer-lost";
import { clearIdeas, signIn } from "./helpers";

/**
 * Principle 7, the answer-lost case for things made with a new id: a comment, a thing on the shopping list, a
 * weighing, a new build for a moved print. When no answer came, the screen says it couldn't, and the person does it
 * again; the send may have landed, so doing it again must not make a second one.
 */
const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });
const tag = () => Math.random().toString(36).slice(2, 7);

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await clearIdeas(page);
  const { spools } = await (await page.request.get("/api/spools")).json();
  for (const spool of spools) await page.request.delete(`/api/spools/${spool.id}`, { headers: headers(page) });
});

/**
 * A lost answer counts as no connection for a moment (lib/connection.ts probes /api/health after 1 s, 3 s later, then every 8 s), when the
 * screen is read-only: wait for the probe that finds it back (none comes if it never went), and for the banner to go.
 */
async function backOnline(page: Page) {
  await page
    .waitForResponse((response) => response.url().endsWith("/api/health") && response.ok(), { timeout: 12_000 })
    .catch(() => undefined);
  await expect(page.getByText(/^Offline\./)).toHaveCount(0);
}

async function makeItem(page: Page, title: string, stage?: "building") {
  const id = crypto.randomUUID();
  const made = await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title, note: "", ...(stage ? { stage } : {}) },
  });
  expect(made.ok()).toBe(true);
  return id;
}

test("a comment whose every answer was lost, sent again from the box, is there once", async ({ page }) => {
  const id = await makeItem(page, "Talk");
  await page.goto(`/ideas/${id}`);
  const comments = async () =>
    ((await (await page.request.get(`/api/items/${id}/comments`)).json()) as { comments: Array<{ body: string }> })
      .comments;
  const lost = await loseAnswer(page, `**/api/items/${id}/comments`, { method: "POST" });
  const field = page.getByRole("textbox", { name: /Say something to/ });
  await field.fill("Glue stick on the plate");
  await field.press("Enter");
  // The send and its retries all land; no answer comes back.
  await expect(page.getByText("That may not have gone through").first()).toBeVisible({ timeout: 20_000 });
  await expect(field).toHaveValue("Glue stick on the plate");
  expect(await comments()).toHaveLength(1);
  await lost.stop();
  await backOnline(page);
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await page.waitForTimeout(1500);
  expect(await comments()).toHaveLength(1);
  await expect(page.getByText("Glue stick on the plate")).toHaveCount(1);
  // It is a comment like any other: deleting it deletes it on the server.
  await page.getByRole("list", { name: "Comments" }).getByText("Glue stick on the plate").hover();
  await page.getByRole("button", { name: "Options for your comment" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(async () => (await comments()).length).toBe(0);
});

test("a thing added to the shopping list whose answer was lost, added again, is on the list once", async ({ page }) => {
  await page.goto("/shopping");
  const name = `Nozzle wipes ${tag()}`;
  const onServer = async () =>
    (
      (await (await page.request.get("/api/shopping-items")).json()) as { shoppingItems: Array<{ name: string }> }
    ).shoppingItems.filter((item) => item.name === name);
  // The change feed doesn't get through either: the screen hasn't heard the add landed (once it has, the id is
  // spent and the same line is a new thing: answer-lost-4.spec.ts).
  await page.route("**/api/changes*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), changes: [] } });
  });
  const lost = await loseAnswer(page, "**/api/shopping-items", { method: "POST" });
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  await field.fill(name);
  await field.press("Enter");
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  expect(await onServer()).toHaveLength(1);
  await lost.stop();
  await backOnline(page);
  await field.fill(name);
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await page.waitForTimeout(1500);
  expect(await onServer()).toHaveLength(1);
  await page.reload();
  await expect(page.getByRole("list", { name: "To buy" }).getByRole("listitem").filter({ hasText: name })).toHaveCount(
    1,
  );
});

test("a weighing whose answer was lost, saved again, is one weighing", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/spools", { headers: headers(page), data: { id, material: "PLA", colorName: "Scale" } });
  // Counted in grams: a first weighing.
  await page.request.post(`/api/spools/${id}/weighings`, {
    headers: headers(page),
    data: { id: crypto.randomUUID(), gramsLeft: 900 },
  });
  await page.goto(`/pantry/${id}`);
  const weighings = async () =>
    ((await (await page.request.get(`/api/spools/${id}/usage`)).json()) as { weighings: unknown[] }).weighings;
  const weigh = async () => {
    await page.getByRole("button", { name: "Weigh it" }).click();
    const sheet = page.getByRole("dialog", { name: "Weigh it" });
    await sheet.getByLabel("On the scale").fill("700");
    await sheet.getByLabel("The empty spool weighs").fill("250");
    await sheet.getByRole("button", { name: "Save weighing" }).click();
  };
  const lost = await loseAnswer(page, `**/api/spools/${id}/weighings`, { method: "POST" });
  await weigh();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  expect(await weighings()).toHaveLength(2);
  await lost.stop();
  await backOnline(page);
  await weigh();
  await expect(page.getByText("Weighed: about 450 g")).toBeVisible();
  expect(await weighings()).toHaveLength(2);
});

for (const between of ["answered", "lost"] as const)
  test(`a weighing whose answer was lost, made again after another weighing (${between}), is a new one`, async ({
    page,
  }) => {
    const id = crypto.randomUUID();
    await page.request.post("/api/spools", {
      headers: headers(page),
      data: { id, material: "PLA", colorName: "Again" },
    });
    await page.request.post(`/api/spools/${id}/weighings`, {
      headers: headers(page),
      data: { id: crypto.randomUUID(), gramsLeft: 900 },
    });
    await page.goto(`/pantry/${id}`);
    const gramsLeft = async () =>
      (
        (await (await page.request.get("/api/spools")).json()) as { spools: Array<{ id: string; gramsLeft: number }> }
      ).spools.find((spool) => spool.id === id)?.gramsLeft;
    const weigh = async (onScale: string) => {
      await page.getByRole("button", { name: "Weigh it" }).click();
      const sheet = page.getByRole("dialog", { name: "Weigh it" });
      await sheet.getByLabel("On the scale").fill(onScale);
      await sheet.getByLabel("The empty spool weighs").fill("250");
      await sheet.getByRole("button", { name: "Save weighing" }).click();
    };
    const lost = await loseAnswer(page, `**/api/spools/${id}/weighings`, { method: "POST" });
    await weigh("700");
    await expect(page.getByText("That may not have gone through").first()).toBeVisible();
    if (between === "answered") await lost.stop();
    await backOnline(page);
    // Mistyped, then put right: the first weight again, now the newest weighing.
    await weigh("600");
    await expect.poll(gramsLeft).toBe(350);
    if (between === "answered") await expect(page.getByText("Weighed: about 350 g")).toBeVisible();
    else {
      await expect(page.getByText("That may not have gone through").first()).toBeVisible();
      await lost.stop();
      await backOnline(page);
    }
    await weigh("700");
    await expect(page.getByText("Weighed: about 450 g")).toBeVisible();
    await expect.poll(gramsLeft).toBe(450);
  });

test("a print moved to a new build whose answer was lost, moved again, makes one new build", async ({ page }) => {
  const id = await makeItem(page, "Two prints", "building");
  for (const outcome of ["success", "failed"]) {
    const made = await page.request.post(`/api/items/${id}/attempts`, {
      headers: headers(page),
      data: { id: crypto.randomUUID(), outcome, printedAt: Date.now() - 60_000 },
    });
    expect(made.ok()).toBe(true);
  }
  const builds = async () =>
    ((await (await page.request.get("/api/items?stage=building")).json()) as { items: Array<{ id: string }> }).items;
  await page.goto(`/builds/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Two prints");
  // The change feed doesn't get through either, so the screen keeps what it put back.
  await page.route("**/api/changes*", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), changes: [] } });
  });
  const move = async () => {
    await page
      .getByRole("button", { name: /Options for attempt 2/ })
      .first()
      .click();
    await page.getByRole("button", { name: "Move to another build" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Its own build/ })
      .click();
  };
  const lost = await loseAnswer(page, /\/api\/attempts\/[^/]+\/move$/, { method: "POST" });
  await move();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  expect(await builds()).toHaveLength(2);
  await lost.stop();
  await backOnline(page);
  // The screen put it back where it was; the person moves it again.
  const answered = page.waitForResponse((r) => /\/api\/attempts\/[^/]+\/move$/.test(r.url()) && r.ok());
  await move();
  // The second move really went out and was answered. (The first move's toast, shown at once, can still be up: the
  // app is back sooner now, and a new toast comes first.)
  await answered;
  await expect(page.getByText(/^Moved to/).first()).toBeVisible();
  await page.waitForTimeout(1000);
  expect(await builds()).toHaveLength(2);
  // The build it came from is still there, and still shown: the answer to a move with nothing left to move.
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Two prints");
  await expect(page.getByRole("button", { name: /Options for attempt 1/ })).toBeVisible();
});

test("Undo of a delete whose answers were all lost brings it back on the server", async ({ page }) => {
  const id = await makeItem(page, "Deleted, or not");
  await page.goto(`/ideas/${id}`);
  await expect(page.getByRole("textbox", { name: "Title" })).toHaveValue("Deleted, or not");
  const lost = await loseAnswer(page, `**/api/items/${id}`, { method: "DELETE" });
  await page.getByRole("button", { name: "Delete idea" }).click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await lost.landed();
  await expect(page.getByText("That may not have gone through").first()).toBeVisible();
  // The delete landed, though the screen couldn't tell.
  expect((await page.request.get(`/api/items/${id}`)).status()).toBe(404);
  await lost.stop();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => (await page.request.get(`/api/items/${id}`)).status()).toBe(200);
});
