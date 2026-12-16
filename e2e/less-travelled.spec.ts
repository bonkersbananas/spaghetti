import { expect, type Page, test } from "@playwright/test";
import { clearIdeas, clearTwists, signIn, smallTargets } from "./helpers.ts";

const origin = (page: Page) => new URL(page.url()).origin;

test.beforeEach(async ({ page }) => {
  await signIn(page);
});

test("the Printer page is read in the order it is drawn: what is low comes before Upkeep on screen and for Tab", async ({
  page,
}) => {
  const headers = { Origin: origin(page) };
  // A low spool in a bay, so "Running low" shows under the bays.
  const spool = crypto.randomUUID();
  await page.request.post("/api/spools", {
    headers,
    data: { id: spool, material: "PLA", colorName: "Walk teal", colorHex: "#2c8a87", remaining: "low" },
  });
  await page.request.put("/api/printer/slots/A1", { headers, data: { spoolId: spool } });
  try {
    await page.goto("/printer");
    const low = page.getByRole("heading", { name: /^Running low/ });
    const upkeep = page.getByRole("heading", { name: /^Upkeep/ });
    await expect(low).toBeVisible();
    await expect(upkeep).toBeVisible();
    // A CSS `order` that swapped them on a wide screen left Tab visiting the one below first: whichever comes first in
    // the page must come first on screen.
    const order = await page.evaluate(() => {
      const find = (name: string) =>
        Array.from(document.querySelectorAll("h2")).find((h) => h.textContent?.trim().startsWith(name)) as HTMLElement;
      const a = find("Running low");
      const b = find("Upkeep");
      const aFirstInPage = !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);
      return { aFirstInPage, aTop: a.getBoundingClientRect().top, bTop: b.getBoundingClientRect().top };
    });
    expect(order.aFirstInPage ? order.aTop <= order.bTop : order.bTop <= order.aTop).toBe(true);
  } finally {
    await page.request.put("/api/printer/slots/A1", { headers, data: { spoolId: null } });
    await page.request.delete(`/api/spools/${spool}`, { headers });
  }
});

test.describe("twists and archived ideas", () => {
  test.afterEach(async ({ page }) => {
    await clearTwists(page);
    await clearIdeas(page);
  });

  test("a twist card with nothing but a name says it once; with its own words it keeps the name under them", async ({
    page,
  }) => {
    const headers = { Origin: origin(page) };
    await clearTwists(page);
    await page.request.post("/api/twists", {
      headers,
      data: { id: crypto.randomUUID(), name: "Walk planter, looser" },
    });
    await page.request.post("/api/twists", {
      headers,
      data: { id: crypto.randomUUID(), name: "Walk hook, thicker", note: "Two more mm at the neck." },
    });
    await page.goto("/twists");
    // The name fills the index card's face, and no second copy of it sits under the card.
    await expect(page.getByRole("link", { name: /Walk planter, looser/ })).toBeVisible();
    await expect(page.getByText("Walk planter, looser")).toHaveCount(1);
    // A twist with its own words: the words on the face, the name under them.
    await expect(page.getByText("Two more mm at the neck.")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Walk hook, thicker" })).toBeVisible();
  });

  test("an archived idea with a long name shows more than one line of it", async ({ page }) => {
    const headers = { Origin: origin(page) };
    await clearIdeas(page);
    const id = crypto.randomUUID();
    const title = "Modern Scraper for Bambu Lab P1S / P2S / X1C / X2D with a very long wide name that keeps going";
    await page.request.post("/api/items", { headers, data: { id, title, note: "to put away" } });
    await page.request.patch(`/api/items/${id}`, { headers, data: { archived: true } });
    await page.goto("/ideas");
    await page
      .getByText(/^Archived/)
      .first()
      .click();
    const name = page.getByRole("list", { name: "Archived" }).getByText(/^Modern Scraper/);
    await expect(name).toBeVisible();
    const lines = await name.evaluate(
      (el) => el.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(el).lineHeight),
    );
    expect(lines).toBeGreaterThan(1.5);
  });
});

test("the new-spool sheet's colour swatches are 44 px targets on a phone", { tag: "@phone" }, async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phone only");
  await page.goto("/pantry");
  await page
    .getByRole("button", { name: /^Add (a )?spool/ })
    .filter({ visible: true })
    .first()
    .click();
  await expect(page.getByRole("dialog", { name: "New spool" })).toBeVisible();
  await page.waitForTimeout(400);
  expect(await smallTargets(page, "[role=dialog]")).toEqual([]);
});
