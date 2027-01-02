import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import { SEED_PASSWORD, SEED_USERS } from "../scripts/lib/local-app.ts";

/**
 * How much JavaScript each screen loads before it first shows (gzip, kB), on the production build with no service
 * worker: a heavy import that slips into every screen fails here rather than on a phone. Most of it is React, the
 * router, TanStack Query, sheets (vaul and Radix), toasts and motion, which every screen needs at once.
 *
 * Each screen has a ceiling, all of them in CEILING_KB. A pull request is held only to the screens it makes heavier:
 * CI hands this test main's latest sizes (E2E_FIRST_LOAD_BASE; main's own runs keep them in the Actions cache, see
 * docs/ci.md), so a screen that only main made heavier never fails someone else's pull request. Without main's sizes
 * (a run on your machine) every screen is held to its ceiling.
 *
 * Over a ceiling: move what the first view doesn't show out of the first load (a dynamic import, a lazy sheet, a file
 * of its own: see AGENTS.md and the notes on illustrations, Chip, sonner and lib/pantry-queries), or, when it belongs
 * there, raise that screen's ceiling and say why in the pull request. PERF_FILES=1 prints each screen's files with
 * their gzip sizes: diff them against a main worktree to see what grew (build both with SPAGHETTI_CHUNK_NAMES=1 and
 * run with E2E_SKIP_BUILD=1 to see the files by name; the sizes are a few kB bigger then).
 */

/**
 * 2027-01-02: /builds up 0.5 kB. It was 0.14 kB under its ceiling, less than chunk names alone move it, and its cards
 * now read a "for" line naming two people ("for you & Mila"). The names offered under the line load lazily.
 *
 * 2027-01-01: /search up 0.5 kB. It was 0.26 kB under its ceiling, and the outbox, which every screen needs at once to
 * send what waits, grew 0.25 kB to keep a print whose build is deleted and brought back.
 *
 * 2026-12-29: ceilings lowered by what the build config took off every signed-in screen, 6.7 to 7.9 kB gzip (scripts/vite-preload.ts;
 * nothing people see changed). The lists of files to preload, and the file names in them and in the imports between chunks, were 21 to
 * 24 kB of each of those screens (15 kB of lists, 6 to 9.5 kB of names; /sign-in 12): chunks are now named by their hash alone, and a
 * list leaves out what is loaded already. Now /sign-in 174.2 /today 270.8 /ideas 246.2 /builds 241.5 /journal 255.0 /search 255.7
 * /pantry 233.5 /printer 230.3: each ceiling is that plus 1.5 to 2 kB.
 */

/**
 * 2026-12-21: ceilings raised by 3.5 kB for motion 15 (nothing people see or feel moved). Its renderer and gestures grew: every screen
 * is 3.0 to 3.1 kB gzip heavier than on motion 14 (sign-in 173.7 -> 176.7, /today 273.8 -> 276.9, /ideas 248.4 -> 251.5,
 * /builds 243.4 -> 246.5, /journal 257.3 -> 260.2, /search 257.9 -> 261.0, /pantry 235.6 -> 238.6, /printer 238.5 -> 241.5). The
 * growth sits in motion's own chunks (its visual elements and SVG detection, measure, press), which the app can't leave out: each
 * ceiling is now that plus 1.5 to 2 kB, as before.
 */

/**
 * 2026-12-18: ceilings lowered by what the dependency update (PR 911) took off every screen, about 10 kB gzip (nothing people see
 * changed: the screenshots match main's). It is vite 8.3 -> 8.4, which brought its bundler (rolldown 1.2 -> 1.5): it folds the
 * router's and query's small shared chunks (matchContext, store, link, queryOptions, removable and others, about 35 kB in all)
 * into the entry, and the entry plus what is left comes to 10 kB less. Now /sign-in 173.7 /today 273.8 /ideas 248.4 /builds 243.4
 * /journal 257.2 /search 257.8 /pantry 235.3 /printer 238.4: each ceiling is that plus 1.5 to 2 kB.
 */

/**
 * 2026-12-18: /today 286.5, /ideas 261.0 and /builds 255.4 sat on their ceilings. Won back, nothing people see moved: the chips'
 * arrow-key code (lib/roving-group.ts) loads after the first draw (it had become a chunk of its own in the first load); the
 * Journal's and Search's URL filters (lib/filters.ts) left lib/journal, which the route tree pulled into every screen; the
 * attempt writes of a capture sent to an attempt (lib/attempt-saves) load when it is sent; the service worker's registration
 * (lib/service-worker.ts) loads once the page has loaded. Now /today 285.1 /ideas 259.2 /builds 253.6 /journal 267.7 /search
 * 268.2 /pantry 246.2 /printer 248.9: each 1.8 kB or more under its ceiling.
 *
 * 2026-12-12: /ideas and /search were over their ceilings on main (261.2 and 272.7), growth in steps under GREW_KB. Won back, nothing people
 * see moved: photo warming (lib/warm-photos.ts), the big-upload code (outbox.ts) and the Home Screen layout nudges (lib/viewport-nudges.ts)
 * load once the app is idle or with the first big file; the sections' icons keep only regular and fill (sections.ts); tag options left
 * lib/builds (lib/tag-options.ts), so Search no longer loads the build writes. Now /today 285.4 /ideas 259.6 /builds 254.4 /journal
 * 268.5 /search 269.0 /pantry 247.4 /printer 249.8: each at least 1 kB under its ceiling. Check the screens against their ceilings
 * (not main's sizes) now and then: only growth of 0.5 kB or more in one pull request fails CI.
 *
 * Main's size plus 5 kB of room, rounded up. Measured on main on 2026-11-13, after the first-load win-back (the shell's
 * itemName no longer pulls the journal's cards into every screen, big uploads load when the first one goes), in gzip kB:
 *   /sign-in 179.8   /today 286.8   /ideas 253.5   /builds 261.4   /journal 270.4   /search 269.7   /pantry 252.0   /printer 253.8
 * 2026-12-10: every ceiling but /sign-in lowered to the size now plus 1.5 to 2 kB: the change feed (lib/live.ts) loads once the app is
 * idle, 1.9 to 3.6 kB off each screen. /today 285.2 /ideas 258.9 /builds 253.9 /journal 268.0 /search 269.7 /pantry 247.2 /printer 249.6.
 * Raise a screen's ceiling only for code that screen shows at once, and say why in the pull request.
 * 2026-11-15: /today and /journal +2: the "Since Thursday" gate on both (the block itself loads only when there is a catch-up, but its
 * lazy import adds its dependency list to the gate's chunk, about 1.5 kB gzip).
 * 2026-11-25: /builds +1: Done as a photo grid (PrintTile and BuildTile, about 0.5 kB gzip; the Year's mosaic stays apart, it is another screen).
 * 2026-11-23: /ideas +1, /builds +1, /pantry +2 and /printer +2: the watcher that slices a model an agent added (lib/model-read.ts, about
 * 0.6 kB gzip) runs in the shell on every screen, like the one that resizes an agent's photos; loading it lazily only moved its chunk into the first load.
 * 2026-11-22: /today, /ideas, /journal and /search +1 to +2: the saved copy is repaired when read back and keyed to the build (sanitizeCached, appVersion), and the outbox drops an outcome it has no word for (about 0.4 kB gzip in the main bundle); the error screen's report loads with that screen.
 * 2026-11-18: /pantry +1: the phone's compact spool tile (SpoolChip) and its remembered Tiles / Compact choice, both drawn on the Pantry at once (about 0.9 kB gzip).
 * 2026-11-19: /pantry and /printer +1: both draw what the next-slot offer and the new-spool sheet open from (the slot wiring on each page, about
 * 0.2 kB gzip); the lookups, product picks and the offer itself are in chunks that load on the first tap, and what else grew on these screens since
 * 2026-11-18 came with the Start a build change to lib/items (+0.3 kB, on every screen that reads the items).
 * 2026-11-16: /today +1: note faces that are only a link show the link's words (linkWords, 0.3 kB) and mini cards set notes on
 * their own scale (NoteFace), both drawn on Today's cards, and Today's Up next carries the one-line batched toast (lib/up-next).
 * 2026-11-16: /ideas +1: the one cover rule every card picks its picture with (shared/cover.ts, coverOf in lib/previews.ts),
 * and the card pieces IdeaCard shared with the build cards (ReactionGlance, ForField) in chunks of their own, now that the
 * build cards no longer load IdeaCard: that took 3.1 kB off Today and 5.3 kB off Builds.
 * 2026-11-17: /ideas +2: mirror links (3dgo.app) read as their source model (shared/mirrors.ts, in modelSite and the model mark
 * every card and the idea's note use), a note that is only a link shows it once as its card, and a shared title loses its site's name.
 * 2026-11-18: /ideas, /journal and /pantry +2: the quiet unread dot on the Journal tab and Today's sidebar item (UnreadDot and the
 * unread-comments query, about 1.1 kB gzip), drawn by the shell on every screen; main's /journal was already 0.6 over its ceiling.
 * 2026-11-21: /today +1 and /journal +2: a print from the printer is the printer's, not whoever paired the bridge (decision
 * 0076), so the cards on the bed, Lately and the Journal's entries draw the printer's mark and "From the printer" in the
 * avatar's place (about 0.5 kB gzip, with the print's question from the same pull request). Kept small: the mark and its
 * glyph are CSS (printer-mark, printer-glyph), the line and the "Who started it?" tap load with the card's other printer
 * parts (print-place-lazy.ts), and none of it is in the avatar every screen loads. Main's /journal was already 1.0 over.
 * 2026-12-07: /ideas -10.2 (269.7 to 259.5 kB; ceiling 270 to 263), nothing people see moved: the default printer setup left shared/spools.ts
 * (-3.2 on every screen that reads the printer, the shell), the capture sheet's attempt writes left lib/builds.ts (-2), the settings diffs
 * (shared/attempt-changes.ts) left shared/attempts.ts (-1.5), the photo resizer loads when a photo is processed (-1.5), the drop overlay
 * and the Started rows load once the screen has drawn (-0.7, -1.3). Other screens fell 0.2 to 3.9 or stayed. The next addition to Ideas
 * needs room of its own: look at PERF_FILES=1 before raising this.
 * 2026-12-04: /ideas +4: the inbox in time (decision 0092), all drawn at once: the groups and their cut by Stockholm's calendar (shared/idea-groups.ts
 * with week.ts, about 1 kB), the tile with its note face and its hold (IdeaTile, tile-words, lib/long-press, about 1.5 kB), the fold with its
 * history-entry memory and focus (IdeaGroups, FoldButton, about 1.3 kB). The menus the tile opens stay in the card menu's lazy chunk.
 * 2026-11-23: /today and /journal +1: a Journal attempt card's photo opens the attempt's photos large, with the build's
 * name in the viewer linking back to it (the click handler and the two-step loader's import, about 0.3 kB gzip in the
 * card both screens draw); the viewer itself, its root and its zoom load on the first click. The entry re-exports
 * createRoot for that root (about 0.17 kB on every screen, inside the other screens' 0.5 kB). /today +1 more the same
 * day: with "Which build is this?" on the printing card (PR 659, about 0.3 kB) it measured 298.3 kB against 298.
 * 2026-11-23: ceilings lowered by what a trim saved (nothing people see moved). The summary of an attempt's settings (components/builds/settings.ts)
 * took formatDuration from ui/Field, which dragged the whole Field module (text fields, SaveStatus, two icons, about 3.7 kB gzip) into every
 * screen that draws a Journal entry: it reads @shared/time now. The shell's account menu loader (shell/lazy-account.ts, a list of about 2 kB gzip
 * of the chunks its sheets need) is imported when the browser is idle or the account button is first pressed, not statically. Together:
 * /today and /journal -5.6, /ideas, /builds, /search, /pantry and /printer about -1.9 (ceilings: -5 on /today and /journal, -1 elsewhere but /sign-in).
 * 2026-12-01: /search +1 (the others had room): the shell holds the entry of the answer sheet that bed cards open over any screen
 * (decision 0086): the run's state (lib/answer-run.tsx) and its loader (shell/LazyAnswerRun.tsx), about 0.8 kB gzip on every screen.
 * The sheet itself loads on demand, from a loader module of its own so its list of files is not in the first load.
 * 2026-12-10: ceilings lowered by what a trim saved (nothing people see moved). The item cache (lib/items.ts) imported the
 * settings diff (changesSince, shared/attempt-changes.ts, about 1.8 kB gzip) on every screen to number attempts: it keeps
 * the previous attempt's settings (`before`) and the build page's rows work the chips out (lib/attempt-diff.ts); the small
 * order/merge helpers moved to shared/attempt-order.ts. useVia moved from lib/agents (tokens, revoking) to lib/agents-query,
 * about 1 kB gzip off every screen that says "via". /ideas 262.6 -> 259.8, /builds 258 -> 255.2 (ceilings /ideas 262, /builds 259).
 */
const CEILING_KB = {
  "/sign-in": 176,
  "/today": 272.5,
  "/ideas": 248,
  "/builds": 243.5,
  "/journal": 257,
  "/search": 258,
  "/pantry": 235.5,
  "/printer": 232,
} as const;

/** Changes smaller than this don't make a screen heavier: a renamed chunk moves a few bytes in every screen. */
const GREW_KB = 0.5;

/** Main's sizes, when CI has them: { sizes: { "/today": 296.9, … } }. */
function mainSizes(): Record<string, number> | undefined {
  const file = process.env.E2E_FIRST_LOAD_BASE;
  if (!file || !existsSync(file)) return undefined;
  return (JSON.parse(readFileSync(file, "utf8")) as { sizes: Record<string, number> }).sizes;
}

/** Keeps this run's sizes where CI saves them for the runs after it (main's pushes only). */
function keepSizes(sizes: Record<string, number>) {
  const file = process.env.E2E_FIRST_LOAD_OUT;
  if (!file) return;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ sizes }, null, 2)}\n`);
}

/**
 * The .js a screen needs before it first shows (its heading appears), with
 * sizes before and after gzip. What starts later (section code preloaded
 * once the tab bar is visible, motion's features) doesn't hold the screen up.
 */
async function scriptsLoadedBy(page: Page, path: string, ready: () => Promise<void>) {
  const bodies = new Map<string, Buffer>();
  const pending: Promise<void>[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.endsWith(".js") || url.pathname === "/sw.js") return;
    pending.push(
      response
        .body()
        .then((body) => void bodies.set(url.pathname, body))
        .catch(() => undefined),
    );
  });
  await page.goto(path);
  await ready();
  await page.waitForLoadState("networkidle");
  await Promise.all(pending);
  const before = new Set(
    await page.evaluate(() => {
      const shown = (window as Window & { __shownAt?: number }).__shownAt ?? performance.now();
      return performance
        .getEntriesByType("resource")
        .filter((entry) => entry.startTime <= shown)
        .map((entry) => new URL(entry.name).pathname);
    }),
  );
  const first = [...bodies].filter(([file]) => before.has(file));
  const kb = (bytes: number) => bytes / 1024;
  if (process.env.PERF_FILES) {
    const sizes = first.map(([file, body]) => `${(gzipSync(body).length / 1024).toFixed(1).padStart(6)} ${file}`);
    console.log(`${path}:\n${sizes.sort().reverse().join("\n")}`);
  }
  return {
    files: first.map(([file]) => file),
    zod: first.some(([, body]) => body.includes("ZodError")),
    raw: kb(first.reduce((sum, [, body]) => sum + body.length, 0)),
    gzip: kb(first.reduce((sum, [, body]) => sum + gzipSync(body).length, 0)),
  };
}

test("no screen's first load grows past its ceiling, and none loads the rarely used parts", async ({
  browser,
  baseURL,
}) => {
  test.setTimeout(120_000);
  const main = mainSizes();
  const sizes: Record<string, number> = {};
  const rows: string[] = [];
  const over: string[] = [];
  // Loaded only when asked for. The service worker lists every built file, so a renamed one can't pass unnoticed.
  const rarely = ["styleguide", "/read-", "CommandPalette", "ShortcutOverlay"];
  const later = ["/assets/push-", "/assets/passkeys-", "/assets/passkey-offer-show"];
  const worker = await (await fetch(new URL("/sw.js", baseURL))).text();
  for (const lazy of [...rarely, ...later]) expect(worker, `no built file is called ${lazy}`).toContain(lazy);
  for (const [path, ceiling] of Object.entries(CEILING_KB)) {
    // A fresh context per screen, with no service worker: what a first visit downloads.
    const context = await browser.newContext({ baseURL, serviceWorkers: "block" });
    if (path !== "/sign-in") {
      const user = SEED_USERS[0];
      const response = await context.request.post("/api/session", {
        data: { username: user.username, password: SEED_PASSWORD },
        headers: { Origin: new URL(baseURL ?? "").origin },
      });
      expect(response.ok()).toBe(true);
    }
    // Nothing that waits for an idle moment (warming the palette's code, photos for offline) counts as first load.
    await context.addInitScript(() => {
      window.requestIdleCallback = () => 0;
      // An ordinary day: from January 1 to 7 Today also loads its line on the year just ended, which would put it over
      // for that week, and make a pull request heavier than a main measured in December.
      const Real = Date;
      const today = new Real();
      if (today.getMonth() === 0 && today.getDate() < 8) {
        const ahead = 10 * 24 * 3_600_000;
        window.Date = class extends Real {
          constructor(...args: [] | [number]) {
            if (args.length) super(...args);
            else super(Real.now() + ahead);
          }
          static override now() {
            return Real.now() + ahead;
          }
        } as DateConstructor;
      }
      // When the screen first shows: its heading is in the page.
      const observer = new MutationObserver(() => {
        if (!document.querySelector("h1")) return;
        (window as Window & { __shownAt?: number }).__shownAt = performance.now();
        observer.disconnect();
      });
      observer.observe(document, { childList: true, subtree: true });
    });
    const page = await context.newPage();
    const { files, zod, raw, gzip } = await scriptsLoadedBy(page, path, async () => {
      await expect(page.locator("h1").first()).toBeVisible();
    });
    if (process.env.PERF_FILES) console.log(path, files.map((f) => f.split("/").pop()).join(" "));
    sizes[path] = Number(gzip.toFixed(2));
    const was = main?.[path];
    const change = was === undefined ? "" : `  ${gzip - was >= 0 ? "+" : ""}${(gzip - was).toFixed(1)} on main`;
    rows.push(`${path.padEnd(10)} ${raw.toFixed(0).padStart(5)} kB  ${gzip.toFixed(1).padStart(6)} kB gzip${change}`);
    // The styleguide, the .3mf reader, the command palette and the shortcut list wait until they are needed
    // (nothing loads them until asked, except the palette's idle prefetch, switched off here).
    for (const lazy of rarely) {
      expect(
        files.filter((file) => file.includes(lazy) && !file.includes("read-only")),
        `${path} loads ${lazy}`,
      ).toEqual([]);
    }
    // Push, the passkey offer and the sign-out's push step wait for their moment (the idle resync, a password sign-in, Sign out).
    if (path !== "/sign-in") {
      for (const lazy of later) {
        expect(
          files.filter((file) => file.includes(lazy)),
          `${path} loads ${lazy}`,
        ).toEqual([]);
      }
    }
    // zod is for the Worker; a route's validateSearch loads with the app, so the client checks search params by hand.
    expect(zod, `${path} loads zod`).toBe(false);
    // Held to the ceiling only where this change made the screen heavier (or with nothing to compare with).
    // Main's own push runs (E2E_FIRST_LOAD_ON_MAIN) hold every screen outright, so steps under GREW_KB can't creep past.
    const heavier = was === undefined || gzip - was > GREW_KB;
    const onMain = !!process.env.E2E_FIRST_LOAD_ON_MAIN;
    if ((heavier || onMain) && gzip > ceiling) {
      over.push(
        `${path}: ${gzip.toFixed(1)} kB gzip, ceiling ${ceiling} kB${was === undefined || onMain ? "" : ` (main: ${was.toFixed(1)})`}${
          onMain
            ? ". Main itself is over: win it back (AGENTS.md's first-load section) or raise this ceiling in CEILING_KB with a reason"
            : ""
        }`,
      );
    }
    await context.close();
  }
  keepSizes(sizes);
  console.log(`First-load JavaScript per screen${main ? ", against main" : ""}:\n${rows.join("\n")}`);
  expect(over, "over the ceiling").toEqual([]);
});
