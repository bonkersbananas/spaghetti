import { and, count, desc, eq, gt, gte, isNull, lt, lte, ne, or } from "drizzle-orm";
import { type AgentScope, hashToken } from "../../shared/agents.ts";
import { MAX_PHOTO_BYTES } from "../../shared/api.ts";
import { app } from "../app.ts";
import { trustInternalRequest } from "../auth/agent.ts";
import { type Db, getDb } from "../db/index.ts";
import {
  agents,
  agentTokens,
  attemptFiles,
  attempts,
  itemFiles,
  items,
  oauthRefreshTokens,
  photos,
  twistFiles,
  twists,
  uploadLinks,
  users,
} from "../db/schema.ts";
import { fileKey } from "../photos.ts";
import { fileMetadata } from "../routes/files.ts";
import { type FileInfo, MAX_AGENT_FILE_BYTES, readModelFile } from "./file.ts";
import { readAgentImage } from "./image.ts";
import { type MintArgs, type ToolContext, uploadFile, uploadPhoto } from "./send.ts";

/**
 * One-time upload links (decision 0097). An agent with a shell can't be handed a big file through a tool call (base64
 * is garbled or too long), so `upload_link` mints a token for `PUT /up` (sent in the X-Upload-Token header, never in
 * the path, so no request log holds it) that takes exactly one file, once, for a few minutes. What arrives goes through
 * the very code `add_file` and `add_photo` use (send.ts), as the agent that asked for the link.
 */

export const LINK_MINUTES = 15;
/** A link taking a bad file (garbled, wrong type, refused) opens again this many times, then is spent. */
export const MAX_TRIES = 3;
/** Links an agent may hold at once (made, not yet used or lapsed). */
export const MAX_LIVE_LINKS = 10;
/** A request that took a link and never finished (the connection dropped) is taken for lost after this long. */
export const STALE_CLAIM_MS = 2 * 60_000;
/** The path the app answers on: PUT, the file as the body, the token in this header. */
export const LINK_PATH = "/up";
export const TOKEN_HEADER = "X-Upload-Token";
const TOKEN_PREFIX = "upl_";

export type { LinkKind, MintArgs } from "./send.ts";

function newToken(): string {
  // 32 random bytes: 256 bits, base64url.
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return (
    TOKEN_PREFIX +
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "")
  );
}

/** The scope the target's own route needs; or what is wrong with the ask, in words for the agent. */
export function checkAsk(args: MintArgs): { needs: AgentScope } | { error: string } {
  const named = [args.buildId, args.attemptId, args.twistId].filter(Boolean).length;
  if (args.kind === "model") {
    if (named !== 1) return { error: "A model goes to exactly one of build_id, attempt_id or twist_id." };
    const name = args.name?.trim() ?? "";
    if (!/\.(stl|3mf)$/i.test(name)) return { error: "Give the file's name, ending in .stl or .3mf." };
    return { needs: args.attemptId ? "attempts" : "capture" };
  }
  if (args.twistId) return { error: "Twists have no photos of their own: give a build_id (and attempt_id)." };
  if (!args.buildId) return { error: "A photo needs a build_id (and an attempt_id when it shows an attempt)." };
  return { needs: args.attemptId ? "attempts" : "capture" };
}

const PERSON_HAS_FILE =
  "A person added a file there, and an agent doesn't replace what a person added: they remove it in the app first.";

/** Makes a link for what `checkAsk` allowed, if the upload would be taken now. Stores only the token's hash. */
export async function mintUploadLink(
  db: Db,
  who: { agentId: string; tokenId: string; origin: string },
  args: MintArgs,
): Promise<{ url: string; expiresAt: number; token: string } | { error: string }> {
  // What the routes would refuse after the file has travelled, said now.
  if (args.buildId) {
    const item = await db
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.id, args.buildId), isNull(items.deletedAt)))
      .get();
    if (!item) return { error: "No such idea or build (check the build_id with search)." };
  }
  if (args.attemptId) {
    const attempt = await db
      .select({ itemId: attempts.itemId })
      .from(attempts)
      .innerJoin(items, eq(items.id, attempts.itemId))
      .where(and(eq(attempts.id, args.attemptId), isNull(attempts.deletedAt), isNull(items.deletedAt)))
      .get();
    if (!attempt) return { error: "No such attempt (check the attempt_id with get_build)." };
    if (args.kind === "photo" && attempt.itemId !== args.buildId) {
      return { error: "That attempt isn't part of that build: give the build_id of the attempt's build." };
    }
    if (args.kind === "model") {
      const theirs = await db
        .select({ id: attemptFiles.id })
        .from(attemptFiles)
        .where(
          and(
            eq(attemptFiles.attemptId, args.attemptId),
            isNull(attemptFiles.deletedAt),
            isNull(attemptFiles.createdVia),
          ),
        )
        .get();
      if (theirs) return { error: PERSON_HAS_FILE };
    }
  }
  if (args.twistId) {
    const twist = await db
      .select({ id: twists.id })
      .from(twists)
      .where(and(eq(twists.id, args.twistId), isNull(twists.deletedAt)))
      .get();
    if (!twist) return { error: "No such twist (check the twist_id with list_twists)." };
    const theirs = await db
      .select({ id: twistFiles.id })
      .from(twistFiles)
      .where(and(eq(twistFiles.twistId, args.twistId), isNull(twistFiles.deletedAt), isNull(twistFiles.createdVia)))
      .get();
    if (theirs) return { error: PERSON_HAS_FILE };
  }
  const now = Date.now();
  const live = await db
    .select({ n: count() })
    .from(uploadLinks)
    .where(
      and(eq(uploadLinks.agentId, who.agentId), isNull(uploadLinks.doneAt), gt(uploadLinks.expiresAt, new Date(now))),
    )
    .get();
  if ((live?.n ?? 0) >= MAX_LIVE_LINKS) {
    return { error: `There are already ${MAX_LIVE_LINKS} unused upload links: use one, or wait for them to lapse.` };
  }
  const token = newToken();
  const expiresAt = now + LINK_MINUTES * 60_000;
  await db.insert(uploadLinks).values({
    id: crypto.randomUUID(),
    hash: await hashToken(token),
    agentId: who.agentId,
    tokenId: who.tokenId,
    kind: args.kind,
    itemId: args.buildId ?? null,
    attemptId: args.attemptId ?? null,
    twistId: args.twistId ?? null,
    name: args.name?.trim() || (args.kind === "photo" ? "photo" : ""),
    createdAt: new Date(now),
    expiresAt: new Date(expiresAt),
  });
  return { url: `${who.origin}${LINK_PATH}`, expiresAt, token };
}

/** The daily tidy: links that lapsed a day ago. */
export async function pruneUploadLinks(db: Db) {
  await db.delete(uploadLinks).where(lt(uploadLinks.expiresAt, new Date(Date.now() - 24 * 3600_000)));
}

const say = (status: number, text: string) =>
  new Response(`${text}\n`, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });

/** What an answer from Spaghetti itself says first, so an agent never takes it for its sandbox's proxy. */
const FROM_APP = "This answer is from Spaghetti, not a network block.";
const UNKNOWN =
  "It may or may not have been added: check the idea or build in the app (or with get_build) before asking for a new link, so it isn't added twice.";

/** The body into one buffer, cut off at the cap while it is read. */
async function readCapped(request: Request, limit: number): Promise<Uint8Array | "too-large" | "empty"> {
  const reader = request.body?.getReader();
  if (!reader) return "empty";
  const announced = Number(request.headers.get("content-length") ?? 0);
  // Known length: one buffer, filled as the body comes (no list of chunks to join afterwards).
  let buffer = new Uint8Array(announced > 0 && announced <= limit ? announced : 64 * 1024);
  const known = announced > 0 && announced <= limit;
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (total + value.length > limit) {
      await reader.cancel().catch(() => undefined);
      return "too-large";
    }
    if (total + value.length > buffer.length) {
      const grown = new Uint8Array(Math.min(limit, Math.max(buffer.length * 2, total + value.length)));
      grown.set(buffer.subarray(0, total));
      buffer = grown;
    }
    buffer.set(value, total);
    total += value.length;
  }
  if (!total) return "empty";
  return known && total === buffer.length ? buffer : buffer.slice(0, total);
}

/**
 * Who may act when the file arrives. The minting token may have lapsed meanwhile (a connected app's access token
 * lasts an hour and is deleted by the daily tidy), so a link needs the app not to have been disconnected: its token,
 * if it still exists, is not revoked and has the scope; if it is gone, the agent still has a live token or a refresh
 * token (disconnecting removes both). The link's own 15 minutes bound the rest.
 */
async function actingAgent(db: Db, link: { agentId: string; tokenId: string }, needs: AgentScope) {
  const [row] = await db
    .select({ token: agentTokens, agent: agents, user: users })
    .from(agents)
    .innerJoin(users, eq(users.id, agents.ownerId))
    .leftJoin(agentTokens, eq(agentTokens.id, link.tokenId))
    .where(eq(agents.id, link.agentId))
    .limit(1);
  if (!row) return null;
  if (row.token) {
    if (row.token.revokedAt || !row.token.scopes.includes(needs)) return null;
  } else {
    const other = await db
      .select({ id: agentTokens.id })
      .from(agentTokens)
      .where(and(eq(agentTokens.agentId, link.agentId), isNull(agentTokens.revokedAt)))
      .get();
    const refresh = other
      ? null
      : await db
          .select({ hash: oauthRefreshTokens.hash })
          .from(oauthRefreshTokens)
          .where(and(eq(oauthRefreshTokens.agentId, link.agentId), gt(oauthRefreshTokens.expiresAt, new Date())))
          .get();
    if (!other && !refresh) return null;
  }
  return {
    user: row.user,
    agentId: row.agent.id,
    tokenId: link.tokenId,
    scopes: (row.token?.scopes ?? [needs]) as AgentScope[],
  };
}

/** PUT /up, with the link's token in X-Upload-Token: takes the one file the link is for. */
export async function receiveUpload(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== "PUT") {
    return new Response(`Send the file with PUT and the token in ${TOKEN_HEADER}: see upload_link.\n`, {
      status: 405,
      headers: { Allow: "PUT", "Cache-Control": "no-store" },
    });
  }
  const token = request.headers.get(TOKEN_HEADER)?.trim() ?? "";
  const notValid = () =>
    say(404, `${FROM_APP} That upload link isn't valid (no such token): ask for a new one with upload_link.`);
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 100) return notValid();
  const db = getDb(env.DB);
  const link = await db
    .select()
    .from(uploadLinks)
    .where(eq(uploadLinks.hash, await hashToken(token)))
    .get();
  if (!link) return notValid();
  const now = Date.now();
  const spent = () => say(410, `${FROM_APP} That upload link was already used: ask for a new one with upload_link.`);
  if (link.doneAt || link.tries >= MAX_TRIES) return spent();
  if (link.usedAt) {
    // Taken, never finished. Within two minutes it is still arriving; after that the request was cut off, and it
    // may have got as far as the write, so it is closed and the agent checks before asking again.
    if (link.usedAt.getTime() > now - STALE_CLAIM_MS) {
      return say(409, `${FROM_APP} That upload link is being used by another request right now.`);
    }
    await env.DB.prepare("UPDATE upload_links SET done_at = ? WHERE id = ? AND done_at IS NULL")
      .bind(now, link.id)
      .run();
    return say(409, `${FROM_APP} An earlier upload on this link was cut off. ${UNKNOWN}`);
  }
  if (link.expiresAt.getTime() <= now) {
    return say(410, `${FROM_APP} That upload link has expired: ask for a new one with upload_link.`);
  }
  const limit = link.kind === "photo" ? MAX_PHOTO_BYTES : MAX_AGENT_FILE_BYTES;
  const megabytes = Math.round(limit / (1024 * 1024));
  if (Number(request.headers.get("content-length") ?? 0) > limit) {
    return say(413, `${FROM_APP} That file is too large (over ${megabytes} MB).`);
  }
  // One request takes the link: the update changes a row only for the first of any that arrive at once.
  const claimed = await env.DB.prepare(
    "UPDATE upload_links SET used_at = ? WHERE id = ? AND used_at IS NULL AND done_at IS NULL AND expires_at > ? AND tries < ?",
  )
    .bind(now, link.id, now, MAX_TRIES)
    .run();
  if (!claimed.meta.changes) return spent();
  const release = () =>
    env.DB.prepare("UPDATE upload_links SET used_at = NULL, tries = tries + 1 WHERE id = ?").bind(link.id).run();
  const finish = () =>
    env.DB.prepare("UPDATE upload_links SET done_at = ? WHERE id = ?").bind(Date.now(), link.id).run();
  // A 5xx may come after the write was committed: the link stays spent then, so a retry can't add a second file.
  const refuse = async (status: number | undefined, text: string) => {
    const code = status ?? 409;
    if (code < 500) {
      await release();
      return say(code, `${FROM_APP} ${text}`);
    }
    await finish();
    return say(502, `${FROM_APP} ${text.replace(" Nothing was added.", "")} ${UNKNOWN}`);
  };
  // Set once the file is handed to the API: an error before that stored nothing, so the link opens again.
  let writing = false;
  let storedId: string | null = null;
  try {
    const needs: AgentScope = link.attemptId ? "attempts" : "capture";
    const agent = await actingAgent(db, link, needs);
    if (!agent) {
      await finish();
      return say(
        401,
        `${FROM_APP} The access this link was made with has ended (the app was disconnected, or its token revoked or lost the scope). Reconnect it, then ask for a new link with upload_link.`,
      );
    }
    const body = await readCapped(request, limit);
    if (body === "too-large") return await refuse(413, `That file is too large (over ${megabytes} MB).`);
    if (body === "empty") return await refuse(400, "The request had no file in its body. Use curl -T FILE.");
    // As the agent: the same API, scopes and attribution as add_file and add_photo.
    const tool: ToolContext = {
      scopes: agent.scopes,
      call: async (path, init = {}) => {
        const internal = new Request(`${new URL(request.url).origin}${path}`, {
          method: init.method ?? "GET",
          headers: { Authorization: "Bearer internal", Accept: "application/json" },
          body: init.form,
        });
        trustInternalRequest(internal, agent);
        const response = await app.fetch(internal, env, ctx);
        const text = response.status === 204 ? "" : await response.text();
        let json: unknown = null;
        try {
          json = text ? JSON.parse(text) : null;
        } catch {
          // Not JSON.
        }
        return { ok: response.ok, status: response.status, json, text };
      },
    };
    if (link.kind === "photo") {
      let image: ReturnType<typeof readAgentImage>;
      try {
        image = readAgentImage(body);
      } catch (error) {
        return await refuse(
          422,
          `${error instanceof Error ? error.message : "That isn't a photo."} Nothing was added.`,
        );
      }
      writing = true;
      const uploaded = await uploadPhoto(tool, link.itemId as string, image, link.attemptId ?? undefined);
      if (!uploaded.ok) return await refuse(uploaded.status, `${uploaded.text} Nothing was added.`);
      await finish();
      return say(200, `Photo added. photo_id: ${uploaded.photo.id}.`);
    }
    let info: FileInfo;
    try {
      info = readModelFile(body, link.name);
    } catch (error) {
      return await refuse(422, `${error instanceof Error ? error.message : "That isn't a model."} Nothing was added.`);
    }
    if (link.twistId && info.kind !== "model") {
      return await refuse(422, "A twist keeps a model: an .stl or a plain .3mf, not a sliced file. Nothing was added.");
    }
    const target = link.attemptId
      ? { path: `/api/attempts/${link.attemptId}/file` }
      : link.twistId
        ? { path: `/api/twists/${link.twistId}/file/:file` }
        : { path: `/api/items/${link.itemId}/files/:file` };
    writing = true;
    // The bytes go to the bucket once, here; the route is told they are there (as for a big file sent in parts).
    const uploaded = await uploadFile(tool, target, info, async (fileId) => {
      storedId = fileId;
      await env.PHOTOS.put(fileKey(fileId, "file"), info.bytes, { httpMetadata: fileMetadata(info.kind, info.name) });
    });
    if (!uploaded.ok) {
      // Refused for sure: the bytes are no one's. After a 5xx the row may point at them, so they stay.
      if (storedId && (uploaded.status ?? 409) < 500)
        await env.PHOTOS.delete(fileKey(storedId, "file")).catch(() => undefined);
      return await refuse(uploaded.status, `${uploaded.text} Nothing was added.`);
    }
    await finish();
    const box = info.size ? `, about ${info.size.join(" × ")} mm` : "";
    return say(
      200,
      `File added. file_id: ${uploaded.file.id} (${uploaded.file.name}, ${info.kind === "model" ? "a model" : "a sliced file"}${box}). ${
        info.kind === "model"
          ? "The next browser that opens the app slices it and draws its picture."
          : "It was read as a sliced file: its plate, settings and picture are there."
      }`,
    );
  } catch (error) {
    // Never the request or its headers: the token is in one.
    console.error("upload link failed", error instanceof Error ? error.message : "");
    if (!writing) {
      await release().catch(() => undefined);
      return say(500, `${FROM_APP} Something went wrong on our side. Nothing was added; try the same link again.`);
    }
    await finish().catch(() => undefined);
    return say(500, `${FROM_APP} Something went wrong on our side. ${UNKNOWN}`);
  }
}

/** What check_uploads says about one link. */
export type LinkState = "arrived" | "arriving" | "waiting" | "never-reached" | "failed" | "closed-unseen";

export interface LinkReport {
  state: LinkState;
  kind: string;
  name: string;
  /** Where the person adds it by hand: the idea's or build's page (or the twist's). */
  path: string | null;
  tries: number;
}

/**
 * Whether this link's file is there: something was stored on its target during the link's own request, between the
 * claim (`usedAt`) and the end (`doneAt`, or a few seconds after a claim that never ended). Never by name (the app
 * cleans a name, "box copy.stl" is kept as "box.stl") and never by "anything new": a person's photo, or another link's,
 * is not this link's.
 */
async function landed(db: Db, link: typeof uploadLinks.$inferSelect, itemId: string | null) {
  if (!link.usedAt) return false;
  const from = link.usedAt;
  // The write comes before `finish()` sets `doneAt`; only a claim that never ended gets a little slack.
  const to = link.doneAt ?? new Date(link.usedAt.getTime() + 5_000);
  const found = async (query: PromiseLike<unknown>) => Boolean(await query);
  if (link.kind === "photo") {
    if (!itemId) return false;
    return found(
      db
        .select({ id: photos.id })
        .from(photos)
        .where(
          and(
            eq(photos.itemId, itemId),
            isNull(photos.deletedAt),
            gte(photos.createdAt, from),
            lte(photos.createdAt, to),
            link.attemptId ? eq(photos.attemptId, link.attemptId) : undefined,
          ),
        )
        .get(),
    );
  }
  if (link.attemptId) {
    return found(
      db
        .select({ id: attemptFiles.id })
        .from(attemptFiles)
        .where(
          and(
            eq(attemptFiles.attemptId, link.attemptId),
            eq(attemptFiles.createdVia, link.agentId),
            isNull(attemptFiles.deletedAt),
            gte(attemptFiles.createdAt, from),
            lte(attemptFiles.createdAt, to),
          ),
        )
        .get(),
    );
  }
  if (link.twistId) {
    return found(
      db
        .select({ id: twistFiles.id })
        .from(twistFiles)
        .where(
          and(
            eq(twistFiles.twistId, link.twistId),
            eq(twistFiles.createdVia, link.agentId),
            isNull(twistFiles.deletedAt),
            gte(twistFiles.createdAt, from),
            lte(twistFiles.createdAt, to),
          ),
        )
        .get(),
    );
  }
  if (!itemId) return false;
  return found(
    db
      .select({ id: itemFiles.id })
      .from(itemFiles)
      .where(
        and(
          eq(itemFiles.itemId, itemId),
          eq(itemFiles.createdVia, link.agentId),
          isNull(itemFiles.deletedAt),
          gte(itemFiles.createdAt, from),
          lte(itemFiles.createdAt, to),
        ),
      )
      .get(),
  );
}

/**
 * What became of the upload links this agent made in the last day, newest first, for check_uploads. A link nobody
 * ever sent a request to (used_at empty, no tries) is the sandbox's network blocking the app, not a bad file; and
 * only a file or photo found on its target counts as arrived, whatever the link's own bookkeeping says.
 */
export async function reportUploadLinks(
  db: Db,
  agentId: string,
  only?: { buildId?: string; attemptId?: string; twistId?: string },
): Promise<LinkReport[]> {
  const now = Date.now();
  const rows = await db
    .select()
    .from(uploadLinks)
    .where(
      and(
        eq(uploadLinks.agentId, agentId),
        gte(uploadLinks.createdAt, new Date(now - 24 * 3600_000)),
        only?.buildId ? eq(uploadLinks.itemId, only.buildId) : undefined,
        only?.attemptId ? eq(uploadLinks.attemptId, only.attemptId) : undefined,
        only?.twistId ? eq(uploadLinks.twistId, only.twistId) : undefined,
      ),
    )
    .orderBy(desc(uploadLinks.createdAt))
    .limit(20);
  const reports: LinkReport[] = [];
  for (const link of rows) {
    let itemId = link.itemId;
    if (!itemId && link.attemptId) {
      itemId =
        (await db.select({ itemId: attempts.itemId }).from(attempts).where(eq(attempts.id, link.attemptId)).get())
          ?.itemId ?? null;
    }
    const path = itemId ? `/ideas/${itemId}` : link.twistId ? `/twists/${link.twistId}` : null;
    let state: LinkState;
    if (await landed(db, link, itemId)) state = "arrived";
    else if (link.doneAt) state = "closed-unseen";
    else if (link.usedAt && link.usedAt.getTime() > now - STALE_CLAIM_MS) state = "arriving";
    else if (link.usedAt || link.tries > 0) state = "failed";
    else if (link.expiresAt.getTime() <= now) state = "never-reached";
    else state = "waiting";
    reports.push({ state, kind: link.kind, name: link.name, path, tries: link.tries });
  }
  return reports;
}
