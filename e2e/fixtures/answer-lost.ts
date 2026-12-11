import { type BrowserContext, type Page, type Request, type Route, test } from "@playwright/test";

/**
 * Sends that land on the server while their answer never comes back (a page closed on a keepalive request, Wi-Fi
 * that drops the answer, a killed tab): the never-lose case the save layer must survive. Each helper routes the
 * requests matching `url` (a Playwright URL glob or RegExp) and `method`; every other request falls through.
 *
 *   const lost = await loseAnswer(page, "**\/api/items/*", { method: "PATCH" });
 *   ... type, wait for `await lost.landed()` ...
 *   await lost.stop();
 *
 * Playwright's route.fetch() sends the request to the server for real (with the context's cookies); the answer is
 * then thrown away and the page sees the fetch fail with a network error, as if the connection broke on the way back.
 */
type Match = { method?: string; times?: number; when?: (request: Request) => boolean };

const matches = (route: Route, { method, when }: Match) => {
  const request = route.request();
  return (!method || request.method() === method.toUpperCase()) && (!when || when(request));
};

export type LostAnswers = {
  /** The requests that reached the server so far (their bodies as sent). */
  readonly sent: Request[];
  /** Resolves once `count` requests (default 1) have reached the server and had their answers dropped. */
  landed(count?: number): Promise<void>;
  /** Lets later requests through again. */
  stop(): Promise<void>;
};

/** Lets the matching requests reach the server, then drops their answers (the first `times` of them, default all). */
export async function loseAnswer(page: Page, url: string | RegExp, match: Match = {}): Promise<LostAnswers> {
  const sent: Request[] = [];
  // Requests whose answer the server has given and the page was refused: `sent` fills when one is on its way, and
  // landed() judged by that let a test read the server before the write had been made.
  let dropped = 0;
  const waiting: Array<{ count: number; resolve: () => void }> = [];
  const handler = async (route: Route) => {
    if (!matches(route, match) || (match.times !== undefined && sent.length >= match.times)) return route.fallback();
    sent.push(route.request());
    await route.fetch().catch(() => undefined);
    await route.abort("connectionreset").catch(() => undefined);
    dropped += 1;
    for (const wait of waiting.filter((w) => dropped >= w.count)) wait.resolve();
  };
  await page.route(url, handler);
  return {
    sent,
    landed: (count = 1) =>
      dropped >= count ? Promise.resolve() : new Promise((resolve) => waiting.push({ count, resolve })),
    stop: () => page.unroute(url, handler),
  };
}

export type HeldAnswer = {
  /** Resolves once the request has reached the server (the server has answered; the page hasn't seen it). */
  landed: Promise<Request>;
  /** Gives the page the answer now. */
  release(): Promise<void>;
  /** Drops the answer instead: the page sees a network error. */
  lose(): Promise<void>;
};

/**
 * Lets the first matching request reach the server and holds its answer until `release()` (or `lose()`), so that a
 * second action happens between the send landing and the page hearing of it. Later matching requests fall through.
 */
export async function holdAnswer(
  page: Page,
  url: string | RegExp,
  match: Omit<Match, "times"> = {},
): Promise<HeldAnswer> {
  let landed!: (request: Request) => void;
  const landedPromise = new Promise<Request>((resolve) => {
    landed = resolve;
  });
  let decide!: (give: boolean) => void;
  const decided = new Promise<boolean>((resolve) => {
    decide = resolve;
  });
  let taken = false;
  let done: Promise<void> = Promise.resolve();
  const handler = async (route: Route) => {
    if (taken || !matches(route, match)) return route.fallback();
    taken = true;
    let finish!: () => void;
    done = new Promise((resolve) => {
      finish = resolve;
    });
    const response = await route.fetch();
    landed(route.request());
    if (await decided) await route.fulfill({ response }).catch(() => undefined);
    else await route.abort("connectionreset").catch(() => undefined);
    finish();
  };
  await page.route(url, handler);
  const settle = async (give: boolean) => {
    decide(give);
    await done;
    await page.unroute(url, handler);
  };
  return { landed: landedPromise, release: () => settle(true), lose: () => settle(false) };
}

/**
 * A killed page (a crash, Android killing the app, iOS evicting it): no pagehide, nothing after. The storage the page
 * has at this moment (cookies, localStorage, IndexedDB) goes to a new browser context, and the old page is closed only after the copy is taken, so nothing
 * it does on its way out reaches the new one. `before` runs on the new page before it opens `url` (routes, waits).
 */
export async function killAndReopen(
  page: Page,
  url: string,
  before: (next: Page) => Promise<unknown> = async () => {},
): Promise<{ page: Page; context: BrowserContext }> {
  const browser = page.context().browser();
  if (!browser) throw new Error("no browser");
  // IndexedDB too: the offline copy of what the page showed (lib/persist.ts) comes back with it.
  const storageState = await page.context().storageState({ indexedDB: true });
  await page.close({ runBeforeUnload: false });
  const { baseURL, viewport, locale, timezoneId, serviceWorkers, isMobile, hasTouch, deviceScaleFactor, userAgent } =
    test.info().project.use;
  const context = await browser.newContext({
    storageState,
    baseURL,
    viewport,
    locale,
    timezoneId,
    serviceWorkers,
    isMobile,
    hasTouch,
    deviceScaleFactor,
    userAgent,
  });
  const fresh = await context.newPage();
  await before(fresh);
  await fresh.goto(url);
  return { page: fresh, context };
}

/**
 * The matching POSTs hang (bad Wi-Fi: no answer, nothing reaches the server) until `drop()`, which fails them: the
 * page is killed right after, before it could try again.
 */
export async function hangPosts(page: Page, url: string) {
  let drop = () => {};
  const gate = new Promise<void>((resolve) => {
    drop = resolve;
  });
  let reached = false;
  await page.route(url, async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    reached = true;
    await gate;
    await route.abort("connectionreset").catch(() => undefined);
  });
  return { reached: () => reached, drop };
}
