import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers";

/** A title over 40 characters is set a step down, chosen at rest: typing never changes its size under the cursor. */

const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test.afterEach(async ({ page }) => {
  const { items } = await (await page.request.get("/api/items")).json();
  for (const item of items) await page.request.delete(`/api/items/${item.id}`, { headers: { Origin: origin(page) } });
});

test("a long title steps down once the field is left, not while typing", async ({ page }) => {
  const id = crypto.randomUUID();
  await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title: "Fusilli cap", note: "x" },
  });
  await page.goto(`/ideas/${id}`);
  const title = page.getByRole("textbox", { name: "Title" });
  await expect(title).toHaveValue("Fusilli cap");
  const size = () => title.evaluate((el) => getComputedStyle(el).fontSize);
  const short = await size();

  await title.click();
  await title.fill("Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D");
  await expect(title).toHaveValue("Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D");
  await page.waitForTimeout(400);
  expect(await size()).toBe(short); // still the size it had on focus

  await title.blur();
  await expect.poll(size).not.toBe(short);
  expect(Number.parseFloat(await size())).toBeLessThan(Number.parseFloat(short));

  await page.reload();
  await expect(title).toHaveValue("Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D");
  expect(Number.parseFloat(await size())).toBeLessThan(Number.parseFloat(short));
});
