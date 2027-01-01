import { expect, type Locator, type Page, test } from "@playwright/test";
import { SEED_PASSWORD, SEED_USERS } from "../scripts/lib/local-app.ts";

/** The spec file this worker last signed in for: the first sign-in of each file empties the inbox (see `signIn`). */
let emptiedFor = "";

/**
 * Signs in as `user` and lands on the Ideas inbox (what most tests start from). The session is made through the
 * API: the browser context keeps its cookie, so the sign-in form's page loads (two of them, about three seconds on
 * CI, for hundreds of tests) are skipped. The form itself is tested in smoke.spec.ts and passkeys.spec.ts.
 *
 * A worker's specs share its database, and which spec ran before this one changes with every test added anywhere: a
 * file's first sign-in takes away the ideas and builds other specs left.
 */
export async function signIn(
  page: Page,
  user: { username: string } = SEED_USERS[0],
  origin = new URL(page.url() === "about:blank" ? (test.info().project.use.baseURL ?? "") : page.url()).origin,
) {
  const response = await page.request.post("/api/session", {
    headers: { Origin: origin },
    data: { username: user.username, password: SEED_PASSWORD },
  });
  expect(response.ok(), "signing in through the API").toBe(true);
  if (emptiedFor !== test.info().file) {
    await clearIdeas(page, origin);
    emptiedFor = test.info().file;
  }
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
}

/**
 * Opens an address the app answers with a redirect of its own (signed out, a link to the sign-in page). WebKit's
 * goto rejects when the page navigates again before it has loaded, which is what the redirect is; the person ends
 * on the sign-in page either way, and the test's next assertion checks where.
 */
export async function gotoRedirected(page: Page, url: string) {
  await page.goto(url).catch((error: Error) => {
    if (!/interrupted by another navigation/.test(error.message)) throw error;
  });
  // Where WebKit gave up on the goto the redirect is still under way: let it finish before the next navigation.
  await page.waitForURL(/\/sign-in/);
  await page.waitForLoadState("networkidle");
}

/** The same through the sign-in form, for the tests that are about signing in (the quiet passkey offer follows a password sign-in). */
export async function signInWithForm(page: Page) {
  await page.goto("/sign-in");
  await page.getByLabel("Name").fill(SEED_USERS[0].username);
  await page.getByLabel("Password", { exact: true }).fill(SEED_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  // Signing in lands on Today (Journal on phones, which have no Today); these tests start from the inbox.
  await expect(page.getByRole("heading", { level: 1, name: /^(Today|Journal)$/ })).toBeVisible();
  await page.goto("/ideas");
  await expect(page.getByRole("heading", { level: 1, name: "Ideas" })).toBeVisible();
}

/**
 * Rests the pointer on the toast that says `words`, which keeps it (and its Undo) up for as long as the pointer stays.
 * It waits for the toast to stop first: a plain hover() can aim at one still sliding in, which then comes to rest above
 * the pointer and goes after its usual 6 s (Playwright's own check for a still element passes when a frame stalls).
 */
export async function restOnToast(page: Page, words: string) {
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: words });
  await expect
    .poll(() => toast.evaluate((el: HTMLElement) => el.dataset.mounted === "true" && el.getAnimations().length === 0))
    .toBe(true);
  await toast.hover();
  await expect(toast).toHaveAttribute("data-expanded", "true");
}

/** Removes every idea and build through the API, so the next test starts with an empty inbox. */
export async function clearIdeas(page: Page, origin = new URL(page.url()).origin) {
  const response = await page.request.get("/api/items?stage=idea,building,done,shelved&archived=include");
  if (!response.ok()) return;
  const { items } = await response.json();
  for (const item of items) await page.request.delete(`/api/items/${item.id}`, { headers: { Origin: origin } });
}

/** Stops every public link: a test that makes one cleans up, since the next test in the worker shares its database and /api/shares lists them all. */
export async function clearShares(page: Page) {
  const origin = new URL(page.url()).origin;
  const response = await page.request.get("/api/shares");
  if (!response.ok()) return;
  const { shares } = await response.json();
  for (const share of shares) await page.request.delete(`/api/shares/${share.id}`, { headers: { Origin: origin } });
}

/** Removes every twist through the API: a test that makes one cleans up, since the next test in the worker shares its database and the Twists list. */
export async function clearTwists(page: Page) {
  const origin = new URL(page.url()).origin;
  const response = await page.request.get("/api/twists");
  if (!response.ok()) return;
  const { twists } = await response.json();
  for (const twist of twists) await page.request.delete(`/api/twists/${twist.id}`, { headers: { Origin: origin } });
}

/**
 * Controls drawn smaller than 44 px that have no 44 px hit area (`touch-target`), on the visible page or in a sheet.
 * Links inside running text are left out, as WCAG does.
 */
export async function smallTargets(page: Page, within = "body") {
  // A fold or a sheet still opening cuts off the hit areas in it: only what is still small once it is at rest counts.
  let small = await smallTargetsNow(page, within);
  for (let i = 0; small.length && i < 20; i++) {
    await page.waitForTimeout(100);
    small = await smallTargetsNow(page, within);
  }
  return small;
}

function smallTargetsNow(page: Page, within: string) {
  return page.evaluate((selector) => {
    const root = document.querySelector(selector) ?? document.body;
    const small: string[] = [];
    const controls = root.querySelectorAll<HTMLElement>(
      "a[href], button, [role=switch], [role=radio], [role=checkbox], input:not([type=hidden]), select, textarea, summary",
    );
    for (const control of Array.from(controls)) {
      if (control.closest("[aria-hidden=true], [inert]")) continue;
      const box = control.getBoundingClientRect();
      // Hidden, or a native radio under a drawn control (SegmentedControl).
      if (box.width <= 1 || box.height <= 1) continue;
      const style = getComputedStyle(control);
      if (style.visibility === "hidden") continue;
      if (control.tagName === "A" && style.display === "inline" && control.parentElement?.closest("p")) continue;
      // A writing surface that reads as text (a title, the "for" line) is tapped anywhere along its full width.
      if ((control.tagName === "TEXTAREA" || control.tagName === "INPUT") && box.width >= 160 && box.height >= 28)
        continue;
      // A link around a button (the app's way to give a link a button's look) is as big as the button it holds.
      if (control.tagName === "A" && control.querySelector("button")) continue;
      // The hit area: the control, its touch-target (an ::after), or the label it sits in and that label's.
      let width = 0;
      let height = 0;
      for (const element of [control, control.closest("label")]) {
        if (!element) continue;
        const rect = element.getBoundingClientRect();
        const hit = getComputedStyle(element, "::after");
        const extended = hit.content !== "none" && hit.position === "absolute";
        // The ::after is placed in the nearest positioned box: the control, or the row a link is stretched over. It is
        // cut off by whatever hides its overflow from there up, the control itself too.
        let holder: Element = element;
        while (holder.parentElement && getComputedStyle(holder).position === "static") holder = holder.parentElement;
        const within = holder.getBoundingClientRect();
        const middle = { x: within.left + within.width / 2, y: within.top + within.height / 2 };
        const reach = { x: Number.parseFloat(hit.width) / 2 || 0, y: Number.parseFloat(hit.height) / 2 || 0 };
        const area = {
          left: middle.x - reach.x,
          right: middle.x + reach.x,
          top: middle.y - reach.y,
          bottom: middle.y + reach.y,
        };
        for (let at: Element | null = extended ? holder : null; at && at !== document.body; at = at.parentElement) {
          const { overflowX, overflowY } = getComputedStyle(at);
          const cut = at.getBoundingClientRect();
          if (overflowX === "hidden" || overflowX === "clip") {
            area.left = Math.max(area.left, cut.left);
            area.right = Math.min(area.right, cut.right);
          }
          if (overflowY === "hidden" || overflowY === "clip") {
            area.top = Math.max(area.top, cut.top);
            area.bottom = Math.min(area.bottom, cut.bottom);
          }
        }
        width = Math.max(width, rect.width, extended ? area.right - area.left : 0);
        height = Math.max(height, rect.height, extended ? area.bottom - area.top : 0);
      }
      if (width < 43.5 || height < 43.5) {
        const name = (control.getAttribute("aria-label") ?? control.textContent ?? "").trim().slice(0, 40);
        small.push(`${Math.round(width)}×${Math.round(height)} ${control.tagName.toLowerCase()} "${name}"`);
      }
    }
    return small;
  }, within);
}

/**
 * Text on screen in a font that isn't ours: Figtree, Fraunces, the emoji's or the monospace's (docs/design.md). A
 * library's stylesheet can win over app.css without anything looking wrong in the code, as sonner's did for the toasts.
 * 2026 Wrapped has a face of its own (design.md), on its own pages only.
 */
export async function strayFonts(page: Page) {
  return page.evaluate(() => {
    const stray = new Set<string>();
    for (const el of Array.from(document.body.querySelectorAll<HTMLElement>("*"))) {
      const words =
        Array.from(el.childNodes, (node) => (node.nodeType === Node.TEXT_NODE ? node.textContent : ""))
          .join("")
          .trim() || (el as HTMLInputElement).placeholder;
      if (!words || !el.checkVisibility()) continue;
      const font = getComputedStyle(el).fontFamily;
      if (el.closest(".wr-page") && /^"?Wrapped\b/.test(font)) continue;
      if (!/^"?(Figtree Variable|Fraunces Variable|Apple Color Emoji|ui-monospace)\b/.test(font))
        stray.add(`"${words.slice(0, 40)}" in ${font}`);
    }
    return Array.from(stray);
  });
}

/** Rows that scroll sideways with nothing for the keyboard: no tabindex, no focusable item inside. */
export async function strandedScrollers(page: Page) {
  return page.evaluate(() => {
    const focusable =
      'a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])';
    const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0;
    const out: string[] = [];
    for (const el of Array.from(document.querySelectorAll<HTMLElement>("body *"))) {
      const x = getComputedStyle(el).overflowX;
      if (x !== "auto" && x !== "scroll") continue;
      if (el.scrollWidth <= el.clientWidth + 1 || !visible(el)) continue;
      // A card's photos swipe inside its link: the page it opens shows them all to a keyboard (design.md, Card).
      if (el.hasAttribute("data-photos-on-page")) continue;
      if (el.matches(focusable) && el.getAttribute("tabindex") !== "-1") continue;
      if (Array.from(el.querySelectorAll<HTMLElement>(focusable)).some((inner) => visible(inner))) continue;
      out.push(`${el.tagName.toLowerCase()}.${el.className.toString().slice(0, 80)}`);
    }
    return out;
  });
}

/**
 * Waits until the arrow keys are on for the chip group holding `chip` (any one of its chips): lib/roving.ts loads
 * its behaviour after the chips mount, and until then every chip is a Tab stop and the arrows do nothing.
 */
export async function rovingReady(chip: Locator) {
  await expect(chip.locator("xpath=ancestor::*[@data-roved]")).toHaveCount(1);
}

/**
 * Whether the persisted query cache (IndexedDB) holds the text, or anything at all when none is given. Poll it before
 * leaving a page whose next visit must draw from it: it is saved a moment after a change, and the save made as a page
 * goes doesn't always land.
 */
export const cacheHolds = (page: Page, text?: string) =>
  page.evaluate(
    (needle) =>
      new Promise<boolean>((resolve) => {
        const open = indexedDB.open("spaghetti-cache");
        open.onerror = () => resolve(false);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains("queries")) return resolve(false);
          const all = db.transaction("queries").objectStore("queries").getAll();
          all.onsuccess = () => resolve(needle ? JSON.stringify(all.result).includes(needle) : all.result.length > 0);
          all.onerror = () => resolve(false);
        };
      }),
    text,
  );
