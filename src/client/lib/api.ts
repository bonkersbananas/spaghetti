import type { ApiErrorBody } from "@shared/api";
import { IDEMPOTENCY_KEY_HEADER, REPLAYED_HEADER, UNKEYED } from "@shared/idempotency";
import { reportReachable, reportUnreachable } from "./connection";
import { reserveKeepalive, wantsKeepalive } from "./keepalive";
import { writeStarts } from "./older-answers";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

const replayListeners = new Set<() => void>();
/** Calls `listener` after every answer given from the server's memory (routes/_app.tsx fetches the screen again). */
export function onReplay(listener: () => void) {
  replayListeners.add(listener);
  return () => replayListeners.delete(listener);
}

/** Tells the listeners an answer came from the server's memory: after the caller has taken it, so fresh copies land over it. */
export function notifyReplay() {
  setTimeout(() => {
    for (const listener of replayListeners) listener();
  });
}

/** Whether a failed request was answered (a refusal, 4xx): settled. A lost answer or a server error may have landed. */
export const wasAnswered = (error: unknown) => error instanceof ApiError && error.status < 500;

/** How long a write whose answer was lost waits before it is sent once more (under the same key). */
export const RESEND_MS = 700;

const isWrite = (method: string | undefined) => {
  const verb = (method ?? "GET").toUpperCase();
  return verb !== "GET" && verb !== "HEAD" && verb !== "OPTIONS";
};
const comparable = (body: unknown) => body === undefined || body === null || typeof body === "string";

/**
 * Whether the app has painted its first content. Before that nothing is being tapped: the reads of a cold start (and
 * a router loader's) go at once, ahead of the page's pictures, which a frame's wait would let take the connections.
 */
let hasPainted = true;
if (typeof PerformanceObserver === "function" && typeof document !== "undefined") {
  try {
    hasPainted = performance.getEntriesByName("first-contentful-paint").length > 0;
    if (!hasPainted) {
      new PerformanceObserver((list, observer) => {
        if (!list.getEntriesByName("first-contentful-paint").length) return;
        hasPainted = true;
        observer.disconnect();
      }).observe({ type: "paint", buffered: true });
    }
  } catch {
    hasPainted = true;
  }
}

/**
 * Resolves once the frame being drawn has painted. A read waits for it: the queries a screen mounts start their
 * fetches inside the tap that opened it (React runs their effects before that frame paints), and each fetch() costs
 * the main thread a few milliseconds on a slow phone. Its answer can't land before that paint anyway. Not before the
 * app's first paint (see `hasPainted`), and at once where nothing paints (a hidden tab, tests); at most 100 ms when
 * frames don't come.
 */
function afterThisFrame() {
  // Not a promise unless it must wait: even a resolved await hands the connections to the page's pictures first.
  if (!hasPainted || typeof requestAnimationFrame !== "function" || document.visibilityState !== "visible") return;
  return new Promise<void>((resolve) => {
    const fallback = setTimeout(resolve, 100);
    requestAnimationFrame(() =>
      setTimeout(() => {
        clearTimeout(fallback);
        resolve();
      }, 0),
    );
  });
}

/**
 * Fetches JSON from the Worker's /api. Throws ApiError on any non-2xx.
 *
 * A write goes with an idempotency key, one per call (one action), unless the caller gives its own: an autosave's
 * retries of one change, a kept tick sent after a reload, the outbox's tries of one upload, which are that action's
 * resends. When the answer is lost the call sends it once more at once under the same key, and the server answers
 * that from memory if the first send had landed. Paths the server never answers from memory (UNKEYED: one-time codes,
 * secrets, deliveries) are neither keyed nor sent again. `onReplayed` is called when the answer says the request had
 * been done by an earlier send: that answer is as of then, and a screen should fetch the thing again rather than
 * take it.
 */
export async function api<T>(path: string, init: ApiInit = {}): Promise<T> {
  // Reads of the idea or build it changes wait for it (lib/older-answers.ts).
  const over = isWrite(init.method) ? writeStarts(path, init.body) : undefined;
  try {
    return await request<T>(path, init);
  } finally {
    over?.();
  }
}

type ApiInit = RequestInit & { json?: unknown; onReplayed?: () => void; idempotencyKey?: string };

async function request<T>(path: string, init: ApiInit): Promise<T> {
  const { json, headers, onReplayed, idempotencyKey, ...rest } = init;
  const jsonBody = json !== undefined ? JSON.stringify(json) : rest.body;
  const write = isWrite(rest.method);
  const keyed = write && !UNKEYED.test(path);
  const key = keyed ? (idempotencyKey ?? crypto.randomUUID()) : undefined;
  const send = async () => {
    // Writes go at once: an optimistic change is already on screen, and the order of writes is kept.
    const wait = write ? undefined : afterThisFrame();
    if (wait) await wait;
    // Small writes finish even if the page goes away right after (see keepalive.ts). An explicit false wins; an
    // explicit true is sized like the rest: a body over the browser's 64 KiB keepalive quota is refused outright
    // ("Failed to fetch", which reads as offline and is retried for ever), so a big one goes as a normal fetch.
    const release =
      rest.keepalive === true || (rest.keepalive === undefined && wantsKeepalive(rest.method, path))
        ? reserveKeepalive(jsonBody)
        : null;
    try {
      return await fetch(`/api${path}`, {
        credentials: "same-origin",
        ...rest,
        keepalive: !!release,
        headers: {
          Accept: "application/json",
          ...(json !== undefined ? { "Content-Type": "application/json" } : {}),
          ...(key ? { [IDEMPOTENCY_KEY_HEADER]: key } : {}),
          ...headers,
        },
        body: jsonBody,
      });
    } finally {
      release?.();
    }
  };
  let response: Response;
  try {
    try {
      response = await send();
    } catch (error) {
      // The answer may be all that was lost: ask once more, which the key makes the same request. Not for an
      // upload (a big body sent twice), nor when the browser knows there is no network or the request was cancelled.
      if (!key || !comparable(jsonBody) || rest.signal?.aborted || !navigator.onLine) throw error;
      await new Promise((resolve) => setTimeout(resolve, RESEND_MS));
      response = await send();
    }
  } catch (error) {
    // fetch only rejects when the request never got an answer. A request the caller cancelled (a search typed over)
    // says nothing about the connection.
    if (!(rest.signal?.aborted || (error instanceof DOMException && error.name === "AbortError"))) reportUnreachable();
    throw error;
  }
  reportReachable();
  if (response.headers.get(REPLAYED_HEADER) === "true") {
    onReplayed?.();
    notifyReplay();
  }
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (body as ApiErrorBody | null)?.error;
    throw new ApiError(response.status, error?.code ?? "unknown", error?.message ?? "Something went wrong.");
  }
  return body as T;
}
