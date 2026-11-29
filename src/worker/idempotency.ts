import { eq, lte } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { IDEMPOTENCY_KEY, IDEMPOTENCY_KEY_HEADER, REPLAYED_HEADER, UNKEYED } from "../shared/idempotency.ts";
import type { Db } from "./db/index.ts";
import { idempotentRequests } from "./db/schema.ts";
import type { AppEnv } from "./env.ts";
import { apiError } from "./http.ts";

/** How long an answer is kept for a resend; the browser stops resending under one key after a day. */
const KEPT_MS = 2 * 24 * 60 * 60 * 1000;
/** Larger answers aren't kept (a resend is then done again, which every write survives, if less well). */
const MAX_BODY = 256 * 1024;

/** Larger bodies aren't read here to be hashed (an app's JSON or photo is far under it); a key on one can't be reused. */
const MAX_HASHED = 16 * 1024 * 1024;

const hex = (digest: ArrayBuffer) =>
  [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const sha256 = async (bytes: ArrayBuffer | Uint8Array) => hex(await crypto.subtle.digest("SHA-256", bytes));

/**
 * SHA-256 of the body, so that a key sent again with other content is told apart. Read from a copy of the request,
 * so the route gets the body untouched. A form (multipart) is hashed by its parts, in order (each name, and its text
 * or its file's name, type and bytes), not by its bytes: a browser picks a new boundary each time it builds the same
 * form, so the same upload sent again would never match. Anything else (JSON, a raw image) by its bytes. Null for a
 * body over MAX_HASHED or of no stated length, which can't be compared: a key reused on it is refused.
 */
async function bodyHash(c: Context<AppEnv>): Promise<string | null> {
  if (!c.req.raw.body) return sha256(new Uint8Array());
  const length = Number(c.req.header("Content-Length") ?? Number.NaN);
  if (!Number.isFinite(length) || length > MAX_HASHED) return null;
  if (!c.req.header("Content-Type")?.startsWith("multipart/form-data")) {
    return sha256(await c.req.raw.clone().arrayBuffer());
  }
  const form = await c.req.raw
    .clone()
    .formData()
    .catch(() => null);
  if (!form) return sha256(await c.req.raw.clone().arrayBuffer());
  const parts: string[] = [];
  for (const [name, value] of form.entries()) {
    const part = value as unknown as string | File;
    parts.push(
      typeof part === "string"
        ? JSON.stringify([name, part])
        : JSON.stringify([name, part.name, part.type, await sha256(await part.arrayBuffer())]),
    );
  }
  return sha256(new TextEncoder().encode(parts.join("\n")));
}

/**
 * A write with an `Idempotency-Key` header is done once: its answer (any under 500) is kept, and the same key from
 * the same sender gets that answer again, marked `Idempotent-Replayed: true`, without the write being done again. A
 * send whose answer was lost (the page closed on it, the Wi-Fi dropped the answer) can then be sent again safely: it
 * neither makes a second row nor puts back what someone changed since. The same key on another method, path, query or
 * body is refused (422), and so is a key reused on a body too big to compare. Two sends with one key at the same moment may both run; the client sends one at a time.
 */
export const idempotent = createMiddleware<AppEnv>(async (c, next) => {
  const key = c.req.header(IDEMPOTENCY_KEY_HEADER);
  const route = c.req.path.replace(/^\/api/, "") || "/";
  if (key === undefined || c.req.method === "GET" || c.req.method === "HEAD" || UNKEYED.test(route)) {
    return next();
  }
  if (!IDEMPOTENCY_KEY.test(key)) {
    return apiError(c, 400, "invalid", `${IDEMPOTENCY_KEY_HEADER} is 8 to 100 letters, digits, -, _, : or .`);
  }
  const { actor, db } = c.var;
  const id = `${actor.kind}:${actor.id}:${key}`;
  // The query counts: the same key on another query is another request.
  const path = `${c.req.path}${new URL(c.req.url).search}`;
  const hash = await bodyHash(c);
  // The bookkeeping must never cost the write its answer: if it can't be read, the request is done as if new.
  const seen = await db
    .select()
    .from(idempotentRequests)
    .where(eq(idempotentRequests.id, id))
    .get()
    .catch((error) => {
      console.error("idempotency lookup failed", error);
      return undefined;
    });
  if (seen) {
    if (seen.method !== c.req.method || seen.path !== path || hash === null || seen.bodyHash !== hash) {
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
  if (status !== 204 && !c.res.headers.get("Content-Type")?.includes("application/json")) return;
  // The answer is read here (JSON, in memory: a copy read later would wait for the answer to be read, which a page
  // that went away never does); only the insert happens after the answer has gone, so the write doesn't wait on it.
  const body = status === 204 ? null : await c.res.clone().text();
  if (body !== null && body.length > MAX_BODY) return;
  const record = (async () => {
    await db
      .insert(idempotentRequests)
      .values({ id, method: c.req.method, path, bodyHash: hash, status, body, at: new Date() })
      .onConflictDoNothing();
  })().catch((error) => {
    // The write landed and its answer goes back as it is; a resend of it is then done again, as without a key.
    console.error("idempotency record failed", error);
  });
  try {
    c.executionCtx.waitUntil(record);
  } catch {
    // No execution context (a test calling the app directly): written before answering.
    await record;
  }
});

/** The daily tidy: answers older than two days won't be asked for again. */
export async function pruneIdempotent(db: Db, now = Date.now()) {
  await db.delete(idempotentRequests).where(lte(idempotentRequests.at, new Date(now - KEPT_MS)));
}
