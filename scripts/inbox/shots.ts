/**
 * `node scripts/inbox/shots.ts [--port 5300] [--out /tmp/inbox-shots]` takes the Ideas page from the app that
 * `scripts/inbox/seed.ts` keeps running, at 390 and 1440 px in light and dark: the first screen, scrolled to an older
 * month, a fold opened, a tile's menu open and a filter picked. Three ideas go in Up next first, as people have them.
 */
import { mkdirSync } from "node:fs";
import { chromium, type Page } from "@playwright/test";
import { launchOptions } from "../lib/browser.ts";
import { SEED_PASSWORD } from "../lib/local-app.ts";

const arg = (name: string, fallback: string) =>
  process.argv.includes(name) ? (process.argv[process.argv.indexOf(name) + 1] ?? fallback) : fallback;
const origin = `http://127.0.0.1:${arg("--port", "5300")}`;
const out = arg("--out", "/tmp/inbox-shots");
mkdirSync(out, { recursive: true });

const settle = (page: Page, ms = 900) => page.waitForTimeout(ms);
const top = (page: Page) => page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));

const browser = await chromium.launch(launchOptions());
for (const theme of ["light", "dark"] as const) {
  for (const [width, viewport, scale, touch] of [
    [390, { width: 390, height: 844 }, 2, true],
    [1440, { width: 1440, height: 900 }, 1, false],
  ] as const) {
    const name = (what: string) => `${out}/${what}-${theme}-${width}.png`;
    const context = await browser.newContext({
      colorScheme: theme,
      viewport,
      deviceScaleFactor: scale,
      isMobile: touch,
      hasTouch: touch,
      locale: "en-US",
    });
    await context.request.post(`${origin}/api/session`, {
      data: { username: "alex", password: SEED_PASSWORD },
      headers: { Origin: origin },
    });
    const listed = (await (await context.request.get(`${origin}/api/items`)).json()) as {
      items: Array<{ id: string; title?: string | null; createdAt: number; upNext?: boolean }>;
    };
    if (!listed.items.some((item) => item.upNext)) {
      const some = listed.items
        .filter((item) => item.title)
        .sort((a, b) => a.createdAt - b.createdAt)
        .filter((_, n) => n % 9 === 4)
        .slice(0, 3);
      for (const item of some)
        await context.request.patch(`${origin}/api/items/${item.id}`, {
          headers: { Origin: origin },
          data: { upNext: true },
        });
    }
    const page = await context.newPage();
    await page.goto(`${origin}/ideas`);
    await page.waitForSelector("[data-picks] a");
    await page.addStyleTag({ content: "html{scroll-behavior:auto !important}" });
    await settle(page, 2000);
    await page.screenshot({ path: name("first-screen") });

    // Scrolled to an older month.
    const month = page
      .getByRole("heading", { level: 3 })
      .filter({ hasText: /^(October|September)/ })
      .first();
    await month.scrollIntoViewIfNeeded();
    await page.evaluate(() => scrollBy(0, -80));
    await settle(page);
    await page.screenshot({ path: name("older-month") });

    // A fold opened: the first "See all" under a month.
    await top(page);
    const fold = page.getByRole("button", { name: /^See all \d+ from (october|november)/i }).first();
    await fold.scrollIntoViewIfNeeded();
    await fold.click();
    await settle(page);
    await page.evaluate(() => scrollBy(0, -innerHeight * 0.45));
    await settle(page);
    await page.screenshot({ path: name("fold-opened") });

    // A tile's menu.
    await top(page);
    const tile = page
      .getByRole("list", { name: "Ideas" })
      .getByRole("listitem")
      .filter({ has: page.getByRole("button", { name: /^Options for/ }) });
    const target = tile.nth(touch ? 8 : 10);
    await target.scrollIntoViewIfNeeded();
    await target.getByRole("button", { name: /^Options for/ }).click();
    await settle(page, 1100);
    await page.screenshot({ path: name("tile-menu") });
    await page.keyboard.press("Escape");
    await settle(page);

    // A filter picked.
    await top(page);
    await page.getByRole("button", { name: /^Needs designing/ }).click();
    await settle(page, 1200);
    await page.screenshot({ path: name("filter-picked") });
    await context.close();
  }
}
await browser.close();
console.log(`Shots in ${out}`);
