import { eq, lte } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { IDEMPOTENCY_KEY, IDEMPOTENCY_KEY_HEADER, NOT_KEPT, REPLAYED_HEADER } from "../shared/idempotency.ts";
import type { Db } from "./db/index.ts";
import { idempotentRequests } from "./db/schema.ts";
import type { AppEnv } from "./env.ts";
import { apiError } from "./http.ts";

/** How long an answer is kept for a resend; the browser stops resending under one key after a day. */
const KEPT_MS = 2 * 24 * 60 * 60 * 1000;
/** Larger answers aren't kept (a resend is then done again, which every write survives, if less well). */
const MAX_BODY = 256 * 1024;

/** Larger JSON bodies aren't read here just to be hashed (none of the app's are near it). */
const MAX_HASHED = 1024 * 1024;

/**
 * SHA-256 of the body when it is empty or JSON, so that a key sent again with other content is told apart; null for
 * any other body (an upload, a raw image, one with no Content-Type), which is left unread for its route.
 */
async function bodyHash(c: Context<AppEnv>): Promise<string | null> {
  const text = !c.req.raw.body
    ? ""
    : c.req.header("Content-Type")?.includes("application/json") &&
        Number(c.req.header("Content-Length") ?? 0) <= MAX_HASHED
      ? await c.req.text()
      : null;
  if (text === null) return null;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * A write with an `Idempotency-Key` header is done once: its answer (any under 500) is kept, and the same key from
 * the same sender gets that answer again, marked `Idempotent-Replayed: true`, without the write being done again. A
 * send whose answer was lost (the page closed on it, the Wi-Fi dropped the answer) can then be sent again safely: it
 * neither makes a second row nor puts back what someone changed since. The same key on another method, path or JSON
 * body is refused (422). Two sends with one key at the same moment may both run; the client sends one at a time.
 */
export const idempotent = createMiddleware<AppEnv>(async (c, next) => {
  const key = c.req.header(IDEMPOTENCY_KEY_HEADER);
  if (key === undefined || c.req.method === "GET" || c.req.method === "HEAD" || NOT_KEPT.test(c.req.path)) {
    return next();
  }
  if (!IDEMPOTENCY_KEY.test(key)) {
    return apiError(c, 400, "invalid", `${IDEMPOTENCY_KEY_HEADER} is 8 to 100 letters, digits, -, _, : or .`);
  }
  const { actor, db } = c.var;
  const id = `${actor.kind}:${actor.id}:${key}`;
  // Only JSON bodies are compared (an upload's would mean reading it all here); its id says what it is anyway.
  const hash = await bodyHash(c);
  const seen = await db.select().from(idempotentRequests).where(eq(idempotentRequests.id, id)).get();
  if (seen) {
    if (seen.method !== c.req.method || seen.path !== c.req.path || seen.bodyHash !== hash) {
      return apiError(c, 422, "key_reused", `That ${IDEMPOTENCY_KEY_HEADER} was used for another request.`);
    }
    c.header(REPLAYED_HEADER, "true");
    if (seen.body === null) return c.body(null, seen.status as 204);
    c.header("Content-Type", "application/json");
    return c.body(seen.body, seen.status as 200);
  }
  await next();
  const { status } = c.res;
  if (status >= 500) return;
  let body: string | null = null;
  if (status !== 204) {
    if (!c.res.headers.get("Content-Type")?.includes("application/json")) return;
    body = await c.res.clone().text();
    if (body.length > MAX_BODY) return;
  }
  await db
    .insert(idempotentRequests)
    .values({ id, method: c.req.method, path: c.req.path, bodyHash: hash, status, body, at: new Date() })
    .onConflictDoNothing();
});

/** The daily tidy: answers older than two days won't be asked for again. */
export async function pruneIdempotent(db: Db, now = Date.now()) {
  await db.delete(idempotentRequests).where(lte(idempotentRequests.at, new Date(now - KEPT_MS)));
}
