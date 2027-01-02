import { expect, test } from "@playwright/test";
import { clearIdeas, signIn } from "./helpers";

test("a phone that can't load any more of the app's files asks for the recovery once, not without end", async ({
  page,
}) => {
  await signIn(page);
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const asked = new Map<string, number>();
  await page.route("**/assets/*.js", (route) => {
    const { pathname } = new URL(route.request().url());
    asked.set(pathname, (asked.get(pathname) ?? 0) + 1);
    return route.abort("internetdisconnected");
  });
  // A file the page hasn't loaded yet, through the loader the app's own imports go through.
  await page.getByRole("link", { name: "Printer" }).first().click();
  await expect.poll(() => asked.size).toBeGreaterThan(0);
  await page.waitForTimeout(2000);
  expect(Math.max(...asked.values())).toBeLessThan(10);
});

test("a screen whose file is missing doesn't reload away a photo the phone couldn't keep", async ({ page }) => {
  // Nothing is loaded ahead while the app is idle, so the next screen's file isn't there.
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 0;
  });
  await signIn(page);
  await clearIdeas(page);
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  // The phone is full, and the server takes nothing yet.
  await page.evaluate(() => {
    IDBObjectStore.prototype.put = () => {
      throw new DOMException("No room", "QuotaExceededError");
    };
  });
  await page.route("**/api/items", (route) =>
    route.request().method() === "POST" ? route.fulfill({ status: 503, json: {} }) : route.fallback(),
  );
  await page.keyboard.press("c");
  const sheet = page.getByRole("dialog", { name: "New idea" });
  await sheet.getByRole("textbox", { name: "Note" }).fill("Only in memory");
  await sheet.getByRole("button", { name: "Save idea" }).click();
  await expect(sheet).toBeHidden();

  await page.evaluate(() => {
    (window as Window & { same?: boolean }).same = true;
  });
  await page.route("**/assets/*.js", (route) => route.abort("internetdisconnected"));
  await page.getByRole("link", { name: "Twists" }).first().click();
  await page.waitForTimeout(2000);
  expect(await page.evaluate(() => (window as Window & { same?: boolean }).same)).toBe(true);

  await page.unroute("**/api/items");
  const notes = async () =>
    ((await (await page.request.get("/api/items?stage=idea")).json()) as { items: { note: string }[] }).items.map(
      (idea) => idea.note,
    );
  await expect.poll(notes, { timeout: 30_000 }).toContain("Only in memory");
  await clearIdeas(page);
});

test("a page whose files are all gone takes a new version, once, and doesn't reload without one", async ({ page }) => {
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 0;
  });
  await signIn(page);
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  const shells: string[] = [];
  page.on("request", (request) => {
    if (request.isNavigationRequest()) shells.push(request.url());
  });
  await page.route("**/assets/*.js", (route) => route.fulfill({ status: 404, body: "" }));
  /** One more file that doesn't load (the error screen can't either, so there is nothing to tap). */
  const fileFails = () =>
    page.evaluate(
      () => void dispatchEvent(Object.assign(new Event("vite:preloadError"), { payload: new Error("gone") })),
    );
  // Only a patchy line: the same build, or no real answer.
  const ask = page.waitForResponse("**/?shell");
  await page.getByRole("link", { name: "Twists" }).first().click();
  await ask;
  await page.waitForTimeout(1000);
  await page.route("**/?shell", (route) => route.fulfill({ status: 503, body: "Try later" }));
  const failed = page.waitForResponse("**/?shell");
  await fileFails();
  await failed;
  await page.waitForTimeout(1000);
  expect(shells).toHaveLength(0);
  // A deploy.
  await page.route("**/?shell", (route) =>
    route.fulfill({ contentType: "text/html", body: '<script type="module" src="/assets/index-new.js"></script>' }),
  );
  await fileFails();
  await expect.poll(() => shells.length).toBe(1);
  await page.waitForTimeout(2000);
  expect(shells).toHaveLength(1);
});
