import type { Page, Request, Route } from "@playwright/test";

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
  const waiting: Array<{ count: number; resolve: () => void }> = [];
  const handler = async (route: Route) => {
    if (!matches(route, match) || (match.times !== undefined && sent.length >= match.times)) return route.fallback();
    sent.push(route.request());
    await route.fetch().catch(() => undefined);
    await route.abort("connectionreset").catch(() => undefined);
    for (const wait of waiting.filter((w) => sent.length >= w.count)) wait.resolve();
  };
  await page.route(url, handler);
  return {
    sent,
    landed: (count = 1) =>
      sent.length >= count ? Promise.resolve() : new Promise((resolve) => waiting.push({ count, resolve })),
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
