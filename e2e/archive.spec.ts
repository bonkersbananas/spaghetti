import { expect, type Page, test } from "@playwright/test";
import { SEED_USERS } from "../scripts/lib/local-app.ts";
import { holdAnswer } from "./fixtures/answer-lost";
import { clearIdeas, restOnToast, signIn } from "./helpers";

const [, sam] = SEED_USERS;
const origin = (page: Page) => new URL(page.url()).origin;

async function makeIdea(page: Page, title: string) {
  const id = crypto.randomUUID();
  const response = await page.request.post("/api/items", {
    headers: { Origin: origin(page) },
    data: { id, title, note: `${title} note` },
  });
  expect(response.ok()).toBe(true);
  return id;
}

const archivedOnServer = async (page: Page) =>
  (await (await page.request.get("/api/items?stage=idea&archived=only")).json()).items.map(
    (item: { title: string }) => item.title,
  );

test.beforeEach(async ({ page }) => {
  await signIn(page);
  await clearIdeas(page);
});
test.afterEach(async ({ page }) => {
  await clearIdeas(page);
});

test("archives from the card menu with an undo, and the foot says how many are put away", async ({ page }) => {
  await makeIdea(page, "Hose clip");
  await makeIdea(page, "Cable chain");
  await page.goto("/ideas");
  // Nothing archived: nothing drawn at the foot.
  await expect(page.getByRole("heading", { name: "Hose clip" })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Archived/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Options for Hose clip" }).click();
  await page.getByRole("button", { name: "Archive", exact: true }).click();
  // Undo is on for 6 s, and a stalled runner can hold this test for longer between two steps (a CI trace showed the
  // page right, Undo on screen, and the next check answered 10 s later). So rest the pointer on the toast, as a person
  // reading it does: Sonner keeps a hovered toast up.
  await restOnToast(page, "Hose clip");
  await expect(page.getByRole("heading", { name: "Hose clip" })).toHaveCount(0);
  await expect.poll(() => archivedOnServer(page)).toEqual(["Hose clip"]);
  await expect(page.getByRole("button", { name: "Archived 1" })).toBeVisible();

  // Undo puts it straight back.
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("heading", { name: "Hose clip" })).toBeVisible();
  await expect.poll(() => archivedOnServer(page)).toEqual([]);
  await expect(page.getByRole("button", { name: /^Archived \d/ })).toHaveCount(0);
});

test("Delete stands apart from Archive in the card menu @phone", async ({ page, isMobile }) => {
  await makeIdea(page, "Hose clip");
  await page.goto("/ideas");
  await page.getByRole("button", { name: "Options for Hose clip" }).click();
  const archive = page.getByRole("button", { name: "Archive", exact: true });
  const remove = page.getByRole("button", { name: "Delete idea" });
  // Both boxes are read in one go: the sheet may still be sliding up.
  const gap = () =>
    remove.evaluate(
      (el, above) => el.getBoundingClientRect().top - (above as Element).getBoundingClientRect().bottom,
      above,
    );
  await expect(remove).toBeVisible();
  const above = await archive.elementHandle();
  // Half a row for a finger, half that for a mouse. Polled: a popover scales in, and reads a little small until it has.
  await expect.poll(gap).toBeGreaterThanOrEqual(isMobile ? 24 : 12);
});

test("an archived idea is found by search, says so, and is brought back from its page", async ({ page }) => {
  const id = await makeIdea(page, "Tangerine peeler");
  await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { archived: true } });
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tangerine peeler" })).toHaveCount(0);

  await page.goto("/search?q=tangerine");
  const found = page.getByRole("link", { name: /Tangerine peeler/ });
  await expect(found).toBeVisible();
  await expect(found).toContainText("Archived");
  await found.click();
  await expect(page.getByText("Archived, out of the inbox.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Up next" })).toHaveCount(0);

  await page.getByRole("button", { name: "Bring back" }).first().click();
  await expect(page.getByText("Archived, out of the inbox.")).toHaveCount(0);
  await expect.poll(() => archivedOnServer(page)).toEqual([]);
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { name: "Tangerine peeler" })).toBeVisible();
});

test("the archived list at the foot opens the rows, newest archived first, and Bring back leaves it", async ({
  page,
}) => {
  const ids = [await makeIdea(page, "First away"), await makeIdea(page, "Second away"), await makeIdea(page, "Kept")];
  for (const id of ids.slice(0, 2)) {
    await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { archived: true } });
    await new Promise((done) => setTimeout(done, 20));
  }
  await page.goto("/ideas");
  const foot = page.getByRole("button", { name: "Archived 2" });
  await expect(foot).toBeVisible();
  await foot.click();
  const list = page.getByRole("list", { name: "Archived" });
  await expect(list.getByRole("link")).toHaveText([/Second away/, /First away/]);

  await list
    .getByRole("listitem")
    .filter({ hasText: "First away" })
    .getByRole("button", { name: "Bring back" })
    .click();
  await expect(page.getByRole("button", { name: "Archived 1" })).toBeVisible();
  await expect.poll(() => archivedOnServer(page)).toEqual(["Second away"]);
});

test("starting an archived idea brings it back as it becomes a build", async ({ page }) => {
  const id = await makeIdea(page, "Old plan");
  await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { archived: true } });
  await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { stage: "building" } });
  const { item } = await (await page.request.get(`/api/items/${id}`)).json();
  expect(item.stage).toBe("building");
  expect(item.archivedAt).toBeNull();
});

test("the other person's open Ideas page drops an idea when it is archived", async ({ page, browser }) => {
  await makeIdea(page, "Shared idea");
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { name: "Shared idea" })).toBeVisible();

  const samContext = await browser.newContext({ viewport: page.viewportSize(), baseURL: origin(page) });
  const samPage = await samContext.newPage();
  await signIn(samPage, sam, origin(page));
  await samPage.getByRole("button", { name: "Options for Shared idea" }).click();
  await samPage.getByRole("button", { name: "Archive", exact: true }).click();
  // Alex's page asks again on focus: it must ask after Sam's archive reached the server, or it is answered with the
  // idea still in and only the next 10-second poll of the changes would drop it.
  await expect.poll(() => archivedOnServer(page)).toEqual(["Shared idea"]);

  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByRole("heading", { name: "Shared idea" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Archived 1" })).toBeVisible();
  await samContext.close();
});

test("E archives the focused idea on a laptop", async ({ page, isMobile }) => {
  test.skip(isMobile, "keys are for the laptop");
  await makeIdea(page, "Keyed idea");
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { name: "Keyed idea" })).toBeVisible();
  await page.getByRole("link", { name: /Keyed idea/ }).focus();
  await page.keyboard.press("e");
  await expect(page.getByRole("heading", { name: "Keyed idea" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Undo" })).toBeVisible();
  await expect.poll(() => archivedOnServer(page)).toEqual(["Keyed idea"]);
});

test("after E archives the focused idea, focus goes to the next card and J carries on from there", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "keys are for the laptop");
  await makeIdea(page, "First kept");
  await makeIdea(page, "Second archived");
  await makeIdea(page, "Third kept");
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { name: "Second archived" })).toBeVisible();
  // Newest first: Third kept, Second archived, First kept.
  await page.getByRole("link", { name: /Second archived/ }).focus();
  await page.keyboard.press("e");
  await expect(page.getByRole("heading", { name: "Second archived" })).toHaveCount(0);
  // Not on <body> (J would start again at the top): on the card that took its place.
  await expect(page.getByRole("link", { name: /First kept/ })).toBeFocused();
  await page.keyboard.press("k");
  await expect(page.getByRole("link", { name: /Third kept/ })).toBeFocused();
});

test("a card archived as the list settles leaves the page, and hands the focus on", async ({ page, isMobile }) => {
  test.skip(isMobile, "keys are for the laptop");
  await makeIdea(page, "First kept");
  await makeIdea(page, "Second archived");
  await makeIdea(page, "Third kept");
  // The feed is silent: its refetch would draw the list again and take the card out.
  await page.route("**/api/changes*", (route) =>
    route.fulfill({ json: { changes: [], cursor: 1, more: false, reset: false } }),
  );
  // The list lets its rows slide 700 ms after it is drawn (ui/Reflow.tsx). Here that happens as the card is fading out.
  await page.addInitScript(() => {
    const later = window.setTimeout.bind(window);
    const held: Array<() => void> = [];
    window.setTimeout = ((run: () => void, ms?: number, ...rest: unknown[]) =>
      ms === 700 ? held.push(run) : later(run, ms, ...rest)) as typeof window.setTimeout;
    const watch = () => {
      const leaving = [...document.querySelectorAll("main [data-picks] > li")].some(
        (row) => Number(getComputedStyle(row).opacity) < 0.9,
      );
      if (leaving) for (const run of held.splice(0)) run();
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  });
  // The code that lets rows slide (lib/motion-max.ts) comes once the page is idle: wait until it is here, and has run.
  const slides = page.waitForResponse(/\/motion-max-[^/]*\.js$/);
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { name: "Second archived" })).toBeVisible();
  await page.evaluate(async (url) => {
    const code = (await import(url)) as Record<string, () => Promise<unknown>>;
    await Promise.all(Object.values(code).map((load) => load()));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, (await slides).url());
  // Nor does the write's own answer, which draws the list again too, come before the card has gone.
  const held = await holdAnswer(page, "**/api/items/*", { method: "PATCH" });
  await page.getByRole("link", { name: /Second archived/ }).focus();
  await page.keyboard.press("e");
  await held.landed;
  await expect(page.getByRole("heading", { name: "Second archived" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: /First kept/ })).toBeFocused();
  await held.release();
});

test("Bring back by keyboard hands the focus to the next row's button, not to the top of the page", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "keys are for the laptop");
  const ids = [await makeIdea(page, "Away one"), await makeIdea(page, "Away two"), await makeIdea(page, "Kept")];
  for (const id of ids.slice(0, 2)) {
    await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { archived: true } });
    await new Promise((done) => setTimeout(done, 20));
  }
  await page.goto("/ideas");
  await page.getByRole("button", { name: "Archived 2" }).click();
  const list = page.getByRole("list", { name: "Archived" });
  // Newest archived first: Away two, then Away one.
  await expect(list.getByRole("link")).toHaveText([/Away two/, /Away one/]);
  await list.getByRole("listitem").filter({ hasText: "Away two" }).getByRole("button", { name: "Bring back" }).focus();
  await page.keyboard.press("Enter");
  await expect.poll(() => archivedOnServer(page)).toEqual(["Away one"]);
  await expect(list.getByRole("listitem").filter({ hasText: "Away one" }).getByRole("button")).toBeFocused();
});

test("@phone a quiet Archived way in under the header opens the archived ideas in a sheet, and is gone with none", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "the way in is for phones");
  const id = await makeIdea(page, "Put away for later");
  await makeIdea(page, "Kept in the inbox");
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  // Nothing archived: no way in, and no foot.
  await expect(page.getByRole("button", { name: /Archived/ })).toHaveCount(0);
  await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { archived: true } });
  await page.reload();
  const wayIn = page.getByRole("button", { name: "Archived ideas, 1" });
  await expect(wayIn).toBeVisible();
  // Near the top: above the first card, within reach without scrolling, and a 44 px tap.
  const way = (await wayIn.boundingBox()) as { y: number; height: number };
  const first = (await page.locator("[data-picks] a").first().boundingBox()) as { y: number };
  expect(way.y).toBeLessThan(first.y);
  expect(way.y).toBeLessThan(200);
  expect(await wayIn.evaluate((el) => getComputedStyle(el, "::after").height)).toBe("44px");
  await wayIn.tap();
  const sheet = page.getByRole("dialog", { name: "Archived" });
  await expect(sheet.getByRole("link", { name: /Put away for later/ })).toBeVisible();
  // Bringing the last one back closes the sheet, and the way in goes with it.
  await sheet.getByRole("button", { name: "Bring back" }).tap();
  await expect(sheet).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Archived/ })).toHaveCount(0);
  await expect.poll(() => archivedOnServer(page)).toEqual([]);
});

test("a laptop has no Archived line at the top: its foot is within reach of the keyboard", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "desktop only");
  const id = await makeIdea(page, "Away");
  await page.request.patch(`/api/items/${id}`, { headers: { Origin: origin(page) }, data: { archived: true } });
  await page.goto("/ideas");
  await expect(page.getByRole("button", { name: "Archived 1" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Archived ideas, 1" })).toHaveCount(0);
});
