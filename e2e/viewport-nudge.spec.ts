import { expect, type Page, test } from "@playwright/test";
import { signIn } from "./helpers";

/**
 * lib/viewport.ts: the Home Screen app's fixed bars can stay stuck mid-screen after the document gets much shorter
 * while it is scrolled (the Workshop's Cards to List). Only a real iPhone shows the stuck bars; this pins when the
 * 1 px nudge runs, that it moves nothing at rest, and that it stays out of a browser tab and the desktop.
 */
async function open(page: Page, standalone: boolean) {
  await signIn(page);
  await page.addInitScript((on) => {
    if (on) Object.defineProperty(navigator, "standalone", { value: true });
    const w = window as unknown as { __scrolls: number[] };
    w.__scrolls = [];
    const original = window.scrollTo.bind(window);
    window.scrollTo = ((...args: [number, number]) => {
      w.__scrolls.push(args[1]);
      return original(...args);
    }) as typeof window.scrollTo;
  }, standalone);
  const nudgesLoaded = page.waitForResponse((response) => /viewport-nudges-[\w-]+\.js$/.test(response.url()));
  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
  // The heading shows over the card skeletons while the list loads; when the list answers (an empty inbox is much
  // shorter) the document shrinks by more than SHRINK_NUDGE_PX and the nudge rightly runs, so measure once it has.
  await expect(page.locator(".sg-skeleton")).toHaveCount(0);
  // The nudges start once the app is idle (lib/viewport.ts loads them then): wait for their chunk, then a beat to run it.
  await nudgesLoaded;
  await page.waitForTimeout(200);
}

/** Resolves once the page has drawn a frame: ResizeObserver reports only what a frame has laid out. */
const drawn = (page: Page) =>
  page.evaluate(() => new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/**
 * Makes the page 3000 px taller, scrolls down it, and takes the extra height away again. The tall page is drawn
 * first: the evaluates are a few ms apart, and with no frame between them the page's observer never saw the tall
 * page, so the shrink was no shrink to it (on a slow runner; a person's page is drawn while they scroll down it).
 */
async function growScrollShrink(page: Page, by: number) {
  await page.evaluate(() => {
    const spacer = document.createElement("div");
    spacer.id = "spacer";
    spacer.style.height = "3000px";
    document.body.append(spacer);
    (window as unknown as { __scrolls: number[] }).__scrolls.length = 0;
  });
  await drawn(page);
  await page.evaluate(() => window.scrollTo(0, 2000));
  await drawn(page);
  await page.evaluate(() => {
    (window as unknown as { __scrolls: number[] }).__scrolls.length = 0;
  });
  await page.evaluate((px) => {
    const spacer = document.getElementById("spacer");
    if (spacer) spacer.style.height = `${3000 - px}px`;
  }, by);
}

const scrolls = (page: Page) => page.evaluate(() => (window as unknown as { __scrolls: number[] }).__scrolls);

test("a much shorter document, scrolled, nudges the fixed layout once and ends where it was @phone", async ({
  page,
}) => {
  await open(page, true);
  await growScrollShrink(page, 1500);
  await expect.poll(async () => (await scrolls(page)).length, { timeout: 3000 }).toBe(2);
  const [away = 0, back = 0] = await scrolls(page);
  expect(Math.abs(back - away)).toBe(1);
  await page.waitForTimeout(500);
  expect(await scrolls(page)).toHaveLength(2);
  const y = await page.evaluate(() => window.scrollY);
  expect(y).toBe(back);
});

test("a small shrink does not nudge @phone", async ({ page }) => {
  await open(page, true);
  await growScrollShrink(page, 100);
  await page.waitForTimeout(600);
  expect(await scrolls(page)).toHaveLength(0);
});

test("outside the Home Screen app nothing is nudged @phone", async ({ page }) => {
  await open(page, false);
  await growScrollShrink(page, 1500);
  await page.waitForTimeout(600);
  expect(await scrolls(page)).toHaveLength(0);
});

test("a shrink while a finger is down nudges once it lifts @phone", async ({ page }) => {
  await open(page, true);
  await page.evaluate(() => window.dispatchEvent(new Event("touchstart")));
  await growScrollShrink(page, 1500);
  await page.waitForTimeout(600);
  expect(await scrolls(page)).toHaveLength(0);
  await page.evaluate(() => window.dispatchEvent(new Event("touchend")));
  await expect.poll(async () => (await scrolls(page)).length, { timeout: 3000 }).toBe(2);
});
