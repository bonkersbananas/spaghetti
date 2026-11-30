import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, clearShares, signIn } from "./helpers";

const origin = (page: Page) => new URL(page.url()).origin;
const headers = (page: Page) => ({ Origin: origin(page) });

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearShares(page);
  await clearIdeas(page);
});

test("attempt photo added in the sheet and the page reloaded at once reaches the server", async ({ page }) => {
  const id = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Photo audit", stage: "building" },
  });
  await page.request.post(`/api/items/${id}/attempts`, {
    headers: headers(page),
    data: { id: attemptId, outcome: "failed", note: "x" },
  });
  await page.goto(`/builds/${id}`);
  await page
    .getByRole("button", { name: /Attempt 1/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog");
  await sheet.getByTestId("photo-input").setInputFiles("e2e/fixtures/tugboat.jpg");
  await page.reload();
  await expect
    .poll(
      async () =>
        ((await (await page.request.get(`/api/items/${id}`)).json()) as { item: { photos: unknown[] } }).item.photos
          .length,
      { timeout: 20_000 },
    )
    .toBe(1);
});

test("an attempt with a photo, a note and tags comes back whole from Undo, also after a reload", async ({ page }) => {
  const id = crypto.randomUUID();
  const attemptId = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: headers(page),
    data: { id, title: "Undo audit", stage: "building" },
  });
  await page.request.post(`/api/items/${id}/attempts`, {
    headers: headers(page),
    data: { id: attemptId, outcome: "failed", note: "Whole note", failureTags: ["stringing"] },
  });
  await page.request.put(`/api/items/${id}/photos/${crypto.randomUUID()}`, {
    headers: headers(page),
    multipart: {
      width: "1200",
      height: "900",
      color: "#6b5a4a",
      attemptId,
      large: { name: "large.jpg", mimeType: "image/jpeg", buffer: readFileSync("e2e/fixtures/tugboat.jpg") },
      thumb: { name: "thumb.jpg", mimeType: "image/jpeg", buffer: readFileSync("e2e/fixtures/tugboat.jpg") },
    },
  });
  await page.goto(`/builds/${id}`);
  await page
    .getByRole("button", { name: /Attempt 1/ })
    .first()
    .click();
  const sheet = page.getByRole("dialog", { name: "Attempt 1" });
  await sheet.getByRole("button", { name: "More for this attempt" }).click();
  await page.getByRole("button", { name: "Delete attempt" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.reload();
  await expect(page.getByText("Whole note").first()).toBeVisible();
  const { item } = (await (await page.request.get(`/api/items/${id}`)).json()) as {
    item: { attempts: Array<{ note: string; failureTags: string[] }>; photos: unknown[] };
  };
  expect(item.attempts).toHaveLength(1);
  expect(item.attempts[0]).toMatchObject({ note: "Whole note", failureTags: ["stringing"] });
  expect(item.photos).toHaveLength(1);
});

test("a shopping tick and a reload at once: it stays ticked", async ({ page }) => {
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  const name = `Audit tick ${Math.random().toString(36).slice(2, 7)}`;
  await field.fill(name);
  await field.press("Enter");
  const box = page.getByRole("checkbox", { name: `Bought: ${name}` });
  await box.click();
  await page.reload();
  await expect
    .poll(async () => {
      const { shoppingItems } = await (await page.request.get("/api/shopping-items")).json();
      return shoppingItems.find((thing: { name: string }) => thing.name === name)?.boughtAt != null;
    })
    .toBe(true);
});

test("a share link made and the page reloaded at once is still shared", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", { headers: headers(page), data: { id, title: "Share audit", stage: "idea" } });
  await page.goto(`/ideas/${id}`);
  await page.getByRole("button", { name: "Share idea", exact: true }).click();
  await page.getByRole("button", { name: "Make a link" }).click();
  await page.reload();
  await expect(page.getByRole("button", { name: "Share idea (anyone with the link can look)" })).toBeVisible();
});

test("an earlier tick's answer doesn't forget the later un-tick still on its way", async ({ page }) => {
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  const name = `Audit untick ${Math.random().toString(36).slice(2, 7)}`;
  await field.fill(name);
  await field.press("Enter");
  const box = page.getByRole("checkbox", { name: `Bought: ${name}` });
  await expect(box).toBeVisible();
  // Let the add land first, so both writes below are plain ticks.
  await expect
    .poll(async () => (await (await page.request.get("/api/shopping-items")).json()).shoppingItems.length)
    .toBeGreaterThan(0);
  const gates: Array<() => void> = [];
  const held = (n: number) =>
    new Promise<void>((resolve) => {
      gates[n] = resolve;
    });
  const first = held(0);
  const second = held(1);
  let seen = 0;
  await page.route("**/api/shopping-items/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    seen += 1;
    // Both answers are held: the tick's first, then the un-tick's.
    await (seen === 1 ? first : second);
    await route.fallback();
  });
  await box.click();
  await expect.poll(() => seen).toBe(1);
  await page.getByRole("checkbox", { name: `Bought: ${name}` }).click();
  await expect.poll(() => seen).toBe(2);
  // The tick is answered while the un-tick is still on its way.
  const answered = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url().includes("/shopping-items/"),
  );
  gates[0]?.();
  await answered;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await expect
    .poll(() => page.evaluate(() => localStorage.getItem("spaghetti:unsent:shopping-ticks")))
    .toContain("false");
  gates[1]?.();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("spaghetti:unsent:shopping-ticks"))).toBeNull();
});

test("tick, un-tick, tick again: the first answer doesn't forget the last tick still on its way", async ({ page }) => {
  await page.goto("/shopping");
  const field = page.getByRole("textbox", { name: "Add something to buy" });
  const name = `Audit retick ${Math.random().toString(36).slice(2, 7)}`;
  await field.fill(name);
  await field.press("Enter");
  await expect(page.getByRole("checkbox", { name: `Bought: ${name}` })).toBeVisible();
  await expect
    .poll(async () => (await (await page.request.get("/api/shopping-items")).json()).shoppingItems.length)
    .toBeGreaterThan(0);
  const gates: Array<() => void> = [];
  let seen = 0;
  await page.route("**/api/shopping-items/*", async (route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    const mine = seen++;
    await new Promise<void>((resolve) => {
      gates[mine] = resolve;
    });
    await route.fallback();
  });
  const box = () => page.getByRole("checkbox", { name: `Bought: ${name}` });
  await box().click();
  await expect.poll(() => seen).toBe(1);
  await box().click();
  await expect.poll(() => seen).toBe(2);
  await box().click();
  await expect.poll(() => seen).toBe(3);
  const answered = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url().includes("/shopping-items/"),
  );
  gates[0]?.();
  await answered;
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  // The third tick is still on its way: it is still the kept one.
  expect(await page.evaluate(() => localStorage.getItem("spaghetti:unsent:shopping-ticks"))).toContain("true");
  gates[1]?.();
  gates[2]?.();
  await expect.poll(() => page.evaluate(() => localStorage.getItem("spaghetti:unsent:shopping-ticks"))).toBeNull();
});
