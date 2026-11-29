import type { ApiErrorBody } from "@shared/api";
import { IDEMPOTENCY_KEY_HEADER, REPLAYED_HEADER } from "@shared/idempotency";
import { reportReachable, reportUnreachable } from "./connection";
import { reserveKeepalive, wantsKeepalive } from "./keepalive";
import { answered, keyFor } from "./resend";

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
 * Fetches JSON from the Worker's /api. Throws ApiError on any non-2xx.
 *
 * A write goes with an idempotency key (lib/resend.ts). When its answer is lost it is sent once more at once under the
 * same key, and the server answers that from memory if the first send had landed; a later resend of the same request
 * (an autosave's retry, the next visit) goes with that key too. `onReplayed` is called when the answer says the
 * request had been done by an earlier send: what the server has may have changed since, so a screen that shows
 * the value it sent may want to look again.
 */
export async function api<T>(
  path: string,
  init: RequestInit & { json?: unknown; onReplayed?: () => void } = {},
): Promise<T> {
  const { json, headers, onReplayed, ...rest } = init;
  const jsonBody = json !== undefined ? JSON.stringify(json) : rest.body;
  const write = isWrite(rest.method);
  const key = write ? keyFor(rest.method ?? "POST", path, jsonBody) : undefined;
  const send = async () => {
    // Small writes finish even if the page goes away right after (see keepalive.ts); an explicit keepalive wins.
    const release =
      rest.keepalive === undefined && wantsKeepalive(rest.method, path) ? reserveKeepalive(jsonBody) : null;
    try {
      return await fetch(`/api${path}`, {
        credentials: "same-origin",
        ...rest,
        ...(release ? { keepalive: true } : {}),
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
    // fetch only rejects when the request never got an answer.
    reportUnreachable();
    throw error;
  }
  reportReachable();
  if (key) answered(path, key);
  if (response.headers.get(REPLAYED_HEADER) === "true") onReplayed?.();
  if (response.status === 204) return undefined as T;
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (body as ApiErrorBody | null)?.error;
    throw new ApiError(response.status, error?.code ?? "unknown", error?.message ?? "Something went wrong.");
  }
  return body as T;
}
