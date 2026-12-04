/**
 * Spike: `node scripts/spike/shoot.ts <label> [--port 5300]` signs in to the running app (bulk-ideas.ts) and shoots Ideas at
 * 390 and 1440 px (light): the first screen, and scrolled to about the 50th idea. Prints the measurements.
 */
import { mkdirSync } from "node:fs";
import { chromium } from "@playwright/test";
import { launchOptions } from "../lib/browser.ts";
import { SEED_PASSWORD } from "../lib/local-app.ts";

const label = process.argv[2] ?? "before";
const option = process.argv[3] && !process.argv[3].startsWith("--") ? process.argv[3] : "";
const portArg = process.argv.indexOf("--port");
const origin = `http://127.0.0.1:${portArg >= 0 ? process.argv[portArg + 1] : 5300}`;
const out = `/tmp/shots/${label}`;
mkdirSync(out, { recursive: true });
const browser = await chromium.launch(launchOptions());
for (const [name, viewport, scale, touch] of [
  ["390", { width: 390, height: 844 }, 2, true],
  ["1440", { width: 1440, height: 900 }, 1, false],
] as const) {
  const context = await browser.newContext({
    colorScheme: process.env.DARK ? "dark" : "light",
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
  if (process.env.UPNEXT) {
    const listed = (await (await context.request.get(`${origin}/api/items`)).json()) as
      | { items?: Array<{ id: string; title?: string | null; createdAt: number }> }
      | Array<{ id: string; title?: string | null; createdAt: number }>;
    const some = (Array.isArray(listed) ? listed : (listed.items ?? []))
      .filter((i) => i.title)
      .sort((a, b) => a.createdAt - b.createdAt)
      .filter((_, n) => n % 9 === 4)
      .slice(0, 3);
    for (const [n, i] of some.entries())
      await context.request.patch(`${origin}/api/items/${i.id}`, {
        headers: { Origin: origin },
        data: { upNext: n === 0 || true },
      });
  }
  const page = await context.newPage();
  if (option === "new")
    await page.addInitScript(
      (at) => localStorage.setItem("spike.ideas.seen", String(at)),
      Date.now() - 4.2 * 86_400_000,
    );
  await page.goto(`${origin}/ideas${option ? `?o=${option}` : ""}`);
  await page.waitForSelector("[data-picks] a");
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${out}/${name}-first.png` });
  const m = await page.evaluate(() => {
    const cards = Array.from(document.querySelectorAll<HTMLElement>("main [data-picks] a[href^='/ideas/']"));
    const top = (el: Element) => el.getBoundingClientRect().top + scrollY;
    const vh = innerHeight;
    const visible = cards.filter((c) => {
      const r = c.getBoundingClientRect();
      return r.top < vh - 4 && r.bottom > 40;
    }).length;
    const c50 = cards[49];
    return {
      cards: cards.length,
      visible,
      firstPhotoTop: Math.round(cards[0] ? top(cards[0]) : 0),
      y50: c50 ? Math.round(top(c50)) : null,
      pageHeight: document.documentElement.scrollHeight,
      vh,
      headings: Array.from(document.querySelectorAll("main section h2")).map((h) => h.textContent),
    };
  });
  if (option === "words") {
    await page
      .getByRole("button", { name: /^Christmas/ })
      .click()
      .catch(() => {});
    await page.waitForTimeout(800);
    await page.screenshot({ path: `${out}/${name}-picked.png` });
    await page
      .getByRole("button", { name: /^Christmas/ })
      .click()
      .catch(() => {});
    await page.waitForTimeout(800);
  }
  // Finding one idea by name: the 50th newest idea that has a title. Scrolling = its distance (and the taps a fold needs);
  // Search = real time from the tap on the search icon to its row showing.
  const listed = (await (await context.request.get(`${origin}/api/items`)).json()) as
    | { items?: Array<{ title?: string | null; createdAt: number; stage?: string }> }
    | Array<{ title?: string | null; createdAt: number; stage?: string }>;
  const all = (Array.isArray(listed) ? listed : (listed.items ?? []))
    .filter((i) => i.title && i.stage !== "building")
    .sort((a, b) => b.createdAt - a.createdAt);
  const target = all[49]?.title ?? "";
  await page.evaluate(() => scrollTo(0, 0));
  let taps = 0;
  const link = page.getByRole("link", { name: target, exact: false }).first();
  for (let i = 0; i < 6 && !(await link.count()); i++) {
    const more = page.getByRole("button", { name: /more from/ }).first();
    if (!(await more.count())) break;
    await more.click();
    taps++;
    await page.waitForTimeout(300);
  }
  const targetY = await link.evaluate((el) => Math.round(el.getBoundingClientRect().top + scrollY)).catch(() => -1);
  await page.evaluate(() => scrollTo(0, 0));
  console.log(
    name,
    "find",
    JSON.stringify({ target, scrollPx: targetY, screens: +(targetY / m.vh).toFixed(1), foldTaps: taps }),
  );
  {
    const t0 = Date.now();
    if (touch) await page.locator('header a[href^="/search"], main a[href^="/search"]').first().click();
    else await page.keyboard.press("/");
    const box = page.locator('input[type="search"]').first();
    await box.waitFor({ timeout: 8000 });
    await box.pressSequentially(target.split(" ")[0] ?? "", { delay: 0 });
    await page
      .locator("main section[aria-label] a", { hasText: target })
      .first()
      .waitFor({ timeout: 8000 })
      .catch(() => console.log("  (no result row)"));
    console.log(name, "search", `${Date.now() - t0} ms machine time, typing included`);
    await page.goBack();
    await page.waitForSelector("[data-picks] a");
  }
  if (option === "when") {
    await page.goto(`${origin}/ideas?o=when`);
    await page.waitForSelector("[data-picks] a");
    await page.waitForTimeout(1500);
    const more = page.getByRole("button", { name: /^See all.*from november/i }).first();
    if (await more.count()) {
      await more.scrollIntoViewIfNeeded();
      await more.click();
      await page.waitForTimeout(800);
      await page.evaluate(() => scrollBy(0, -(innerHeight * 0.55)));
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${out}/${name}-fold.png` });
    }
    await page.evaluate(() => scrollTo(0, 0));
  }
  const y50 = m.y50 ?? (targetY > 0 ? targetY : 0);
  await page.evaluate((y) => scrollTo(0, y - 120), y50);
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${out}/${name}-50th.png` });
  console.log(name, JSON.stringify({ ...m, screensToThe50th: +(y50 / m.vh).toFixed(1) }));
  await context.close();
}
await browser.close();
