/**
 * pnpm design:shift — what jumps while a page loads: the browser's own layout-shift entries on each main screen, with
 * what moved, by how much and when, on a slow network (the processor is left alone).
 *
 *   pnpm design:shift                          # every screen, 390 and 1440, every visit (about 7 s each: name screens, or run it in the background)
 *   pnpm design:shift today journal            # only these
 *   pnpm design:shift --visit return,fonts     # only these visits
 *   pnpm design:shift --width 390 --keep DIR   # one width; keep the seeded data in DIR and use it when it is there
 *   pnpm design:shift --built                  # measure the build as it is, without a new one
 *
 * The visits: `first` (nothing on the device), `return` (drawn from the saved copy, then the answers), `pictures`
 * (they come once the page is at rest), `fonts` (the same), `news` (a return visit after the other person added
 * something) and `offer` (the offer to turn on notifications hasn't been answered). A shift is "after ready" when the
 * page had no skeleton in view any more: that one happens under a finger. A card growing below the fold isn't listed:
 * the browser counts only what is on screen.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type Browser, type BrowserContext, chromium, type Page } from "@playwright/test";
import { launchOptions } from "./lib/browser.ts";
import { startFakeClaude } from "./lib/fake-claude.ts";
import { type Shift, watchShifts } from "./lib/layout-shifts.ts";
import { SEED_USERS, startBuiltServer } from "./lib/local-app.ts";
import { startSeededApp } from "./lib/seeded-app.ts";
import { root } from "./lib/wrangler.ts";
import { SEED_BUILD_IDS } from "./seed/builds.ts";
import { SEED_IDS } from "./seed/ideas.ts";
import { SEED_LOCALE, SEED_NOW } from "./seed/index.ts";
import { SEED_SPOOL_IDS } from "./seed/pantry.ts";
import { SEED_TWIST_IDS } from "./seed/twists.ts";

const SCREENS: Record<string, string> = {
  today: "/today",
  journal: "/journal",
  ideas: "/ideas",
  idea: `/ideas/${SEED_IDS.deskTidy}`,
  "idea-file": `/ideas/${SEED_IDS.bigTugboat}`,
  builds: "/builds",
  build: `/builds/${SEED_BUILD_IDS.tugboat}`,
  "build-done": `/builds/${SEED_IDS.headphoneStand}`,
  "build-bed": `/builds/${SEED_BUILD_IDS.towelHook}`,
  search: "/search",
  results: "/search?q=petg",
  week: "/journal/week",
  year: "/year",
  workshop: "/workshop",
  pantry: "/pantry",
  spool: `/pantry/${SEED_SPOOL_IDS.sunflower}`,
  printer: "/printer",
  shopping: "/shopping",
  twists: "/twists",
  twist: `/twists/${SEED_TWIST_IDS.bins}`,
  wishlist: "/wishlist",
  deleted: "/deleted",
  agents: "/agents",
};
const VISITS = ["first", "return", "pictures", "fonts", "news", "offer"] as const;
type Visit = (typeof VISITS)[number];

const argv = process.argv.slice(2);
const option = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
const values = new Set(["--width", "--visit", "--keep", "--out"].map(option));
const names = argv.filter((arg) => !arg.startsWith("--") && !values.has(arg));
const unknown = names.filter((name) => !SCREENS[name]);
if (unknown.length)
  throw new Error(`No screen called ${unknown.join(", ")}. Screens: ${Object.keys(SCREENS).join(", ")}`);
const widths = option("--width") ? [Number(option("--width"))] : [390, 1440];
const visits = (option("--visit")?.split(",") ?? VISITS) as Visit[];
const out = resolve(option("--out") ?? join(root, "screenshots/layout-shift.json"));

const keep = option("--keep");
const base = keep ? resolve(keep) : mkdtempSync(join(tmpdir(), "spaghetti-shift-"));
if (!argv.includes("--built")) {
  const built = spawnSync(join(root, "node_modules/.bin/vite"), ["build", "--logLevel", "error"], {
    cwd: root,
    stdio: "inherit",
  });
  if (built.status !== 0) process.exit(built.status ?? 1);
}
if (!existsSync(join(base, "seed"))) {
  const app = await startSeededApp({ port: 5300, built: true, now: SEED_NOW });
  cpSync(app.stateDir, join(base, "seed"), { recursive: true });
  app.stop();
}
const state = join(base, "shift");
rmSync(state, { recursive: true, force: true });
cpSync(join(base, "seed"), state, { recursive: true });

interface Row {
  screen: string;
  width: number;
  visit: Visit;
  shifts: Shift[];
}
const rows: Row[] = [];
const failures: string[] = [];
const PORT = 5330;
const claude = await startFakeClaude(PORT + 100, { scoutAlways: true });
const server = await startBuiltServer({
  port: PORT,
  stateDir: state,
  claudeUrl: claude.url,
  inspectorPort: PORT + 200,
});
const browser = await chromium.launch(launchOptions());
try {
  // One page at a time: visits side by side would slow each other down, and what jumps depends on what comes when.
  // What changes the notebook for everyone (the other person's news, the offer) goes last.
  const last = (visit: Visit) => Number(["news", "offer"].includes(visit));
  const jobs = widths
    .flatMap((width) =>
      Object.keys(SCREENS)
        .filter((screen) => !names.length || names.includes(screen))
        // A phone has no Today (decision 0044).
        .filter((screen) => width >= 768 || screen !== "today")
        .flatMap((screen) => visits.map((visit) => ({ screen, width, visit }))),
    )
    .sort((a, b) => last(a.visit) - last(b.visit));
  for (const job of jobs) {
    try {
      rows.push({ ...job, shifts: await measure(browser, job.screen, job.width, job.visit) });
    } catch (error) {
      failures.push(`${job.screen}-${job.width} ${job.visit}: ${String(error).split("\n")[0]}`);
    }
    // After every visit, so a run that is stopped keeps what it found.
    write();
  }
} finally {
  await browser.close();
  server.stop();
  claude.stop();
  if (!keep) rmSync(base, { recursive: true, force: true });
}

const order = Object.keys(SCREENS);
rows.sort((a, b) => order.indexOf(a.screen) - order.indexOf(b.screen) || a.width - b.width);
for (const { screen, width, visit, shifts } of rows)
  for (const { at, until, value, ready, by, moved, resized } of moves(shifts)) {
    const when = until > at ? `${at} to ${until}` : at;
    console.log(
      `${screen}-${width} ${visit}: ${by} at ${when} ms, score ${value.toFixed(3)}${ready ? ", AFTER READY" : ""}`,
    );
    for (const { what, by } of moved.slice(0, 3)) console.log(`    ${by}  ${what}`);
    for (const what of resized.slice(0, 3)) console.log(`    * ${what}`);
  }
console.log(`\n${rows.length} visits, ${rows.filter((row) => row.shifts.length).length} with a shift, in ${out}`);
if (failures.length) {
  console.error(`\n${failures.length} not measured:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
  process.exitCode = 1;
}

/** Shifts one after another (something easing open, a frame at a time) as one move, without those nobody sees. */
function moves(shifts: Shift[]) {
  const found: Array<Shift & { until: number; x: number; y: number; by: string }> = [];
  for (const shift of shifts.filter(({ value }) => value >= 0.0003)) {
    const [x = 0, y = 0] = (shift.moved[0]?.by.match(/^(-?\d+),(-?\d+)/)?.slice(1) ?? []).map(Number);
    const last = found.at(-1);
    if (last && shift.at - last.until < 120) {
      Object.assign(last, { until: shift.at, x: last.x + x, y: last.y + y, value: last.value + shift.value });
      last.by = `${last.x},${last.y} px`;
    } else found.push({ ...shift, until: shift.at, x, y, by: `${x},${y} px` });
  }
  return found;
}

function write() {
  mkdirSync(join(out, ".."), { recursive: true });
  writeFileSync(out, JSON.stringify({ rows, failures }, null, 1));
}

async function measure(browser: Browser, screen: string, width: number, visit: Visit): Promise<Shift[]> {
  const context = await signedIn(browser, width, visit === "offer");
  try {
    const page = await context.newPage();
    const path = SCREENS[screen] as string;
    if (visit === "return" || visit === "news") {
      await page.goto(path, { waitUntil: "networkidle" });
      await page.locator("h1").first().waitFor();
      // The saved copy is written a moment after the last answer (lib/persist.ts).
      await page.waitForTimeout(1500);
      await page.goto("about:blank");
      if (visit === "news") await somethingNew(width);
      // Past what counts as fresh.
      await context.clock.setFixedTime(SEED_NOW + 40 * 60_000);
    }
    const client = await context.newCDPSession(page);
    await client.send("Network.enable");
    await client.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 150,
      downloadThroughput: (4 * 1024 * 1024) / 8,
      uploadThroughput: (1024 * 1024) / 8,
    });
    const late = visit === "pictures" ? /\/api\/.*(photo|thumb|picture|preview)/ : visit === "fonts" ? /\.woff2/ : null;
    let release = () => {};
    const released = new Promise<void>((done) => (release = done));
    if (late)
      await page.route(late, async (route) => {
        await released;
        await route.continue().catch(() => undefined);
      });
    await page.addInitScript(watchShifts);
    // Not until "load": fonts held back would hold it back.
    await page.goto(path, { waitUntil: "commit" });
    await page.locator("h1").first().waitFor({ timeout: 20_000 });
    // What comes late comes to a page that has been read for a moment.
    if (late) await settled(page, 1000);
    release();
    await settled(page, 1500);
    return await page.evaluate(() => window.__shifts);
  } finally {
    await context.close();
  }
}

/** Waits until nothing has been asked for or answered for `quiet` ms. */
async function settled(page: Page, quiet: number) {
  let last = performance.now();
  const touch = () => (last = performance.now());
  for (const event of ["request", "requestfinished", "requestfailed"] as const) page.on(event as "request", touch);
  const until = performance.now() + 15_000;
  while (performance.now() - last < quiet && performance.now() < until) await page.waitForTimeout(100);
}

async function signedIn(browser: Browser, width: number, offer: boolean, user = SEED_USERS[0] as { username: string }) {
  const phone = width < 768;
  const context: BrowserContext = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    isMobile: phone,
    hasTouch: phone,
    ...SEED_LOCALE,
    baseURL: server.url,
    colorScheme: "light",
    serviceWorkers: "block",
  });
  // Past the whole days the seed counts in, so nothing in it turns a day older between two visits.
  await context.clock.setFixedTime(SEED_NOW + 20 * 60_000);
  // The story's card opens above the page once, and is gone after January 6, 2027: put away, so it hides nothing else.
  await context.addInitScript(() => localStorage.setItem("sg-wrapped", "away"));
  const headers = { Origin: server.url };
  const response = await context.request.post("/api/session", {
    data: { username: user.username, password: SEED_USERS[0].password },
    headers,
  });
  if (!response.ok()) throw new Error(`Signing in failed: ${response.status()}`);
  await context.request.put("/api/push/offer", { data: { dismissed: !offer }, headers });
  return context;
}

/** What the other person did meanwhile: an idea, a comment and a print that worked. */
async function somethingNew(width: number) {
  const sam = await signedIn(browser, width, false, SEED_USERS[1]);
  const headers = { Origin: server.url };
  const id = crypto.randomUUID();
  await sam.request.post("/api/items", { headers, data: { id, title: "Shelf bracket for the hallway", note: "" } });
  await sam.request.post(`/api/items/${SEED_IDS.deskTidy}/comments`, {
    headers,
    data: { id: crypto.randomUUID(), body: "The blue one is in stock again." },
  });
  await sam.request.post(`/api/items/${SEED_BUILD_IDS.tugboat}/attempts`, {
    headers,
    data: { id: crypto.randomUUID(), outcome: "success", note: "Floats upright.", printedAt: SEED_NOW + 60_000 },
  });
  await sam.close();
}
