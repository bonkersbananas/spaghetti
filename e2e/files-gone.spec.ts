import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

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
