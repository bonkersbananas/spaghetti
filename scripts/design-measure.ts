/**
 * pnpm design:measure — asks the browser what it really draws, on every screen and state of
 * scripts/screenshot-routes.ts, and lists what is not in the design system (scripts/lib/drawn-styles.ts): fonts,
 * sizes, colours, contrast, corners, shadows and, on the phone, press targets. A picture can look right while a
 * library's own rule wins over ours, as the toasts' font did (PR 946).
 *
 *   pnpm design:measure                 # every screen at 390 and 1440, light and dark (half an hour: run it in the background)
 *   pnpm design:measure ideas capture   # only these
 *   pnpm design:measure --width 390     # one width
 *   pnpm design:measure --part 1/4      # a quarter of the screens
 *   pnpm design:measure --gently        # one page at a time instead of two
 *   pnpm design:measure --lanes 2       # how many run side by side (default 1; each has its own server, data and browser, about 1.2 GB, and
 *                                       # keeps two processors busy: three of them, or one beside a build, stopped the sandbox twice)
 *   pnpm design:measure --keep DIR      # keep the seeded data in DIR, and use it when it is there
 *   pnpm design:measure --cut           # what can't be read instead: cut, clipped, overlapping or alike texts and rows that scroll
 *                                       # sideways (scripts/lib/cut-texts.ts), on names as long as the real ones, at 375, 390, 768 and 1440
 *   pnpm design:measure --built         # measure the build as it is (made with --minify false), without a new one
 *   pnpm design:measure --out FILE      # where the findings go as JSON (default screenshots/design-measure.json)
 *
 * Most of what it lists is right as it is: it is a list to judge, not a check that passes or fails. Kinds ending in
 * "used" or "opacity" only count what the tokens allow. One visit measures both themes, by switching data-theme.
 * It measures the production build, unminified so that components keep their names.
 */
import { type ChildProcess, fork, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { type Browser, type BrowserContext, chromium, type Page } from "@playwright/test";
import { launchOptions } from "./lib/browser.ts";
import { cutTexts } from "./lib/cut-texts.ts";
import { lostRules, type Stray, strays } from "./lib/drawn-styles.ts";
import { startFakeClaude } from "./lib/fake-claude.ts";
import { SEED_USERS, startBuiltServer } from "./lib/local-app.ts";
import { startSeededApp } from "./lib/seeded-app.ts";
import { root } from "./lib/wrangler.ts";
import { type Shot, shotApp, shots } from "./screenshot-routes.ts";
import { SEED_LOCALE, SEED_NOW } from "./seed/index.ts";

/** One finding: what strays, how often, and where it was seen first. */
interface Finding extends Stray {
  count: number;
  where: string[];
}
interface Batch {
  width: number;
  names: string[];
  /** Look for what is cut (cut-texts.ts) rather than for what isn't in the design system. */
  cut: boolean;
  /** One page at a time. */
  gently: boolean;
}
interface Answer {
  findings: Finding[];
  failures: string[];
}

if (process.send) await lane(Number(process.argv[2]), process.argv[3] as string);
else await main();

async function main() {
  const argv = process.argv.slice(2);
  const option = (name: string) => (argv.includes(name) ? argv[argv.indexOf(name) + 1] : undefined);
  const values = new Set(["--width", "--part", "--lanes", "--out", "--keep"].map(option));
  const only = argv.filter((arg) => !arg.startsWith("--") && !values.has(arg));
  const cut = argv.includes("--cut");
  const widths = option("--width") ? [Number(option("--width"))] : cut ? [375, 390, 768, 1440] : [390, 1440];
  const [part = 1, parts = 1] = (option("--part") ?? "1/1").split("/").map(Number);
  const out = resolve(
    option("--out") ?? join(root, cut ? "screenshots/cut-texts.json" : "screenshots/design-measure.json"),
  );
  const all = shots.map((shot) => shot.name);
  const unknown = only.filter((name) => !all.includes(name));
  if (unknown.length) throw new Error(`No screen called ${unknown.join(", ")}. Screens: ${all.join(", ")}`);
  const chosen = only.length
    ? all.filter((name) => only.includes(name))
    : all.slice(Math.floor(((part - 1) * all.length) / parts), Math.floor((part * all.length) / parts));

  const keep = option("--keep");
  const base = keep ? resolve(keep) : mkdtempSync(join(tmpdir(), "spaghetti-measure-"));
  if (!argv.includes("--built")) {
    const vite = join(root, "node_modules/.bin/vite");
    const built = spawnSync(vite, ["build", "--minify", "false", "--logLevel", "warn"], {
      cwd: root,
      stdio: "inherit",
    });
    if (built.status !== 0) process.exit(built.status ?? 1);
  }
  const seed = join(base, cut ? "seed-long" : "seed");
  if (!existsSync(seed)) {
    const app = await startSeededApp({ port: 5300, built: true, now: SEED_NOW, long: cut });
    cpSync(app.stateDir, seed, { recursive: true });
    app.stop();
  }

  // Small batches from one queue, so no lane is left with the slow screens.
  const batches: Batch[] = widths.flatMap((width) => {
    const here = chosen.filter((name) => {
      const only = shots.find((shot) => shot.name === name)?.width;
      return !only || only === (width < 768 ? 390 : 1440);
    });
    return Array.from({ length: Math.ceil(here.length / 8) }, (_, i) => ({
      width,
      names: here.slice(i * 8, i * 8 + 8),
      cut,
      gently: argv.includes("--gently"),
    }));
  });
  mkdirSync(dirname(out), { recursive: true });
  const total = batches.length;
  const findings = new Map<string, Finding>();
  const failures: string[] = [];
  const lanes = Math.min(Number(option("--lanes") ?? 1), total);
  let answered = 0;
  // After every batch, so a run that is stopped keeps what it found.
  const write = (whole: boolean) => {
    const list = [...findings.values()].sort((a, b) => a.kind.localeCompare(b.kind) || b.count - a.count);
    writeFileSync(out, JSON.stringify({ whole: whole && !failures.length, findings: list, failures }, null, 1));
    return list;
  };
  try {
    await Promise.all(
      Array.from({ length: lanes }, async (_, index) => {
        const state = join(base, `lane-${index}`);
        rmSync(state, { recursive: true, force: true });
        cpSync(seed, state, { recursive: true });
        while (batches.length) {
          const child = fork(import.meta.filename, [String(index), state], { stdio: "inherit" });
          let batch: Batch | undefined;
          let sent = 0;
          child.on("message", (message: Answer | "ready") => {
            if (message !== "ready") {
              batch = undefined;
              merge(findings, message.findings);
              failures.push(...message.failures);
              write(false);
              if (++answered % 5 === 0) console.log(`  ${answered} of ${total} batches`);
            }
            // A server and a browser that have seen a hundred screens hold two gigabytes: start new ones.
            batch = sent++ < 4 ? batches.shift() : undefined;
            child.send(batch ?? "done");
          });
          await ended(child);
          if (batch) failures.push(`${batch.names.join(", ")} at ${batch.width}: the lane stopped`);
          if (!sent) break;
        }
        rmSync(state, { recursive: true, force: true });
      }),
    );
  } finally {
    if (!keep) rmSync(base, { recursive: true, force: true });
  }

  // Lanes that never started leave their batches in the queue: say so, rather than report a clean app.
  for (const { width, names } of batches)
    failures.push(`${names.join(", ")} at ${width}: no lane was left to measure it`);
  const list = write(true);
  const kinds = new Map<string, number>();
  for (const { kind } of list) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
  console.log(`\n${[...kinds].map(([kind, n]) => `${String(n).padStart(5)}  ${kind}`).join("\n")}\n\nin ${out}`);
  if (failures.length) {
    console.error(`\n${failures.length} not measured:\n${failures.map((f) => `  - ${f}`).join("\n")}`);
    process.exitCode = 1;
  }
}

function ended(child: ChildProcess) {
  return new Promise<void>((done) => child.on("exit", () => done()));
}

function merge(into: Map<string, Finding>, found: Finding[]) {
  for (const finding of found) {
    // A cut is told apart by what is cut, not by how wide it was.
    const key = [finding.kind, "hides" in finding ? finding.text : finding.value, finding.component].join("|");
    const known = into.get(key);
    if (!known) into.set(key, finding);
    else {
      known.count += finding.count;
      known.where = [...new Set([...known.where, ...finding.where])].slice(0, 12);
    }
  }
}

/** One lane: its own copy of the seeded notebook, server and browser. It measures the batches it is sent. */
async function lane(index: number, stateDir: string) {
  const port = 5310 + index;
  shotApp.stateDir = stateDir;
  const claude = await startFakeClaude(port + 100, { scoutAlways: true });
  const server = await startBuiltServer({ port, stateDir, claudeUrl: claude.url, inspectorPort: port + 200 });
  const browser = await chromium.launch(launchOptions());
  const contexts = new Map<string, Promise<BrowserContext>>();
  // Each of the two pages of a lane has contexts of its own: going offline and cookies are a whole context's.
  const contextFor = (width: number, signedOut: boolean, side: number) => {
    const key = `${width} ${signedOut} ${side}`;
    const made = contexts.get(key) ?? newContext(browser, server.url, width, signedOut);
    contexts.set(key, made);
    return made;
  };
  // Stopped with the run (Ctrl-C, a crash): the server doesn't stay behind.
  process.on("disconnect", () => {
    server.stop();
    claude.stop();
    process.exit(1);
  });
  process.on("message", async (batch: Batch | "done") => {
    if (batch === "done") {
      await browser.close();
      server.stop();
      claude.stop();
      // The lane's next server has the same port and data: not before this one has let go of them.
      const answers = () =>
        fetch(`${server.url}/api/health`).then(
          () => true,
          () => false,
        );
      for (let i = 0; i < 100 && (await answers()); i++) await new Promise((next) => setTimeout(next, 100));
      process.exit(0);
    }
    const findings = new Map<string, Finding>();
    const failures: string[] = [];
    const visit = async (name: string, side: number, last: boolean) => {
      const began = performance.now();
      const shot = shots.find((one) => one.name === name) as Shot;
      // Offline, the built app needs its service worker for what it loads late, and may queue a write: such a screen
      // has a context of its own, thrown away while still offline, so nothing is sent for the screens after it.
      const offline = name.startsWith("offline");
      const context = await (offline
        ? newContext(browser, server.url, batch.width, false, true)
        : contextFor(batch.width, !!shot.signedOut, side));
      const page = await context.newPage();
      page.setDefaultTimeout(last ? 10_000 : 5000);
      try {
        merge(findings, await measure(page, shot, batch, last));
        return true;
      } catch (error) {
        const why = (error instanceof Error ? error.message : String(error)).split("\n").slice(0, 2).join(" ");
        if (last) failures.push(`${name}-${batch.width}: ${why.slice(0, 200)}`);
        return false;
      } finally {
        await shot.cleanup?.(page).catch(() => undefined);
        if (offline) await context.close();
        else {
          await context.setOffline(false);
          await page.close();
        }
        const took = Math.round(performance.now() - began);
        if (took > 6000)
          console.log(`  slow: ${name} at ${batch.width}, ${(took / 1000).toFixed(1)} s${last ? ", second go" : ""}`);
      }
    };
    // Two at a time: much of a visit is waiting. One that fails, perhaps because the other changed the notebook under
    // it, has another go alone.
    const queue = [...batch.names];
    const again: string[] = [];
    const work = async (side: number) => {
      for (let name = queue.shift(); name; name = queue.shift())
        if (!(await visit(name, side, false))) again.push(name);
    };
    await Promise.all(batch.gently ? [work(0)] : [work(0), work(1)]);
    for (const name of again) await visit(name, 0, true);
    process.send?.({ findings: [...findings.values()], failures } satisfies Answer);
  });
  process.send?.("ready");
}

async function newContext(browser: Browser, url: string, width: number, signedOut: boolean, worker = false) {
  const phone = width < 768;
  const context = await browser.newContext({
    viewport: { width, height: phone ? 844 : 900 },
    isMobile: phone,
    hasTouch: phone,
    ...SEED_LOCALE,
    baseURL: url,
    reducedMotion: "reduce",
    colorScheme: "light",
    serviceWorkers: worker ? "allow" : "block",
  });
  await context.clock.setFixedTime(SEED_NOW);
  if (signedOut) return context;
  const headers = { Origin: url };
  const [user] = SEED_USERS;
  const response = await context.request.post("/api/session", {
    data: { username: user.username, password: user.password },
    headers,
  });
  if (!response.ok()) throw new Error(`Signing in failed: ${response.status()}`);
  await context.request.put("/api/push/offer", { data: { dismissed: true }, headers });
  return context;
}

/** The kinds of element whose rules this lane has already tried, at each width. */
const tried: Record<"phone" | "desktop", string[]> = { phone: [], desktop: [] };

/** Opens a page and waits for 150 ms without a request on its way (`networkidle` waits for 500). */
async function quietly(page: Page, path: string) {
  let open = 0;
  let last = performance.now();
  const count = (by: number) => () => {
    open += by;
    last = performance.now();
  };
  page.on("request", count(1));
  page.on("requestfinished", count(-1));
  page.on("requestfailed", count(-1));
  await page.goto(path);
  const until = performance.now() + 5000;
  while ((open > 0 || performance.now() - last < 150) && performance.now() < until) await page.waitForTimeout(25);
}

async function measure(page: Page, shot: Shot, { width, cut }: Batch, patient: boolean): Promise<Finding[]> {
  if (patient) await page.goto(shot.path, { waitUntil: "networkidle" });
  else await quietly(page, shot.path);
  if (shot.name.startsWith("offline")) await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.locator("h1").first().waitFor();
  await page.evaluate(() => new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next))));
  await shot.prepare?.(page);
  await shot.beforeShot?.(page);
  await page.waitForTimeout(250);
  // A colour on its way from one theme to the other is in neither.
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
  if (cut)
    return (await page.evaluate(cutTexts)).map((one) => ({ ...one, count: 1, where: [`${shot.name}-${width}`] }));
  const found: Finding[] = [];
  for (const theme of ["light", "dark"]) {
    await page.evaluate(async (value) => {
      document.documentElement.dataset.theme = value;
      await new Promise((next) => requestAnimationFrame(() => requestAnimationFrame(next)));
      for (const animation of document.getAnimations())
        if (Number.isFinite(Number(animation.effect?.getComputedTiming().endTime))) animation.finish();
    }, theme);
    const where = [`${shot.name}-${width}${theme === "dark" ? "-dark" : ""}`];
    for (const stray of await page.evaluate(strays, { phone: width < 768 })) found.push({ ...stray, count: 1, where });
  }
  const key = width < 768 ? "phone" : "desktop";
  const lost = await page.evaluate(lostRules, tried[key]);
  tried[key] = lost.seen;
  for (const stray of lost.found) found.push({ ...stray, count: 1, where: [`${shot.name}-${width}`] });
  return found;
}
