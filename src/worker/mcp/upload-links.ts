import { and, eq, gt, isNull, lt, or } from "drizzle-orm";
import { type AgentScope, hashToken } from "../../shared/agents.ts";
import { MAX_PHOTO_BYTES } from "../../shared/api.ts";
import { app } from "../app.ts";
import { trustInternalRequest } from "../auth/agent.ts";
import { type Db, getDb } from "../db/index.ts";
import { agents, agentTokens, attempts, items, twists, uploadLinks, users } from "../db/schema.ts";
import { type FileInfo, MAX_AGENT_FILE_BYTES, readModelFile } from "./file.ts";
import { readAgentImage } from "./image.ts";
import { type ToolContext, uploadFile, uploadPhoto } from "./tools.ts";

/**
 * One-time upload links (decision 0097). An agent with a shell can't be handed a big file through a tool call (base64
 * is garbled or too long), so `upload_link` mints an address on the app's own origin that takes exactly one file, once,
 * for a few minutes. What arrives goes through the very code `add_file` and `add_photo` use (tools.ts uploadFile and
 * uploadPhoto), as the agent token that asked for the link.
 */

export const LINK_MINUTES = 15;
/** A link taking a bad file (garbled, wrong type, refused) opens again this many times, then is spent. */
export const MAX_TRIES = 3;
/** The path the app answers on: PUT, with the file as the body. */
export const LINK_PATH = "/up/";
const TOKEN_PREFIX = "upl_";

export type LinkKind = "model" | "photo";

export interface MintArgs {
  kind: LinkKind;
  buildId?: string;
  attemptId?: string;
  twistId?: string;
  name?: string;
}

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

/** The scope the target's own route needs, and what a link needs to say. Returns an error for the agent when the ask is wrong. */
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

/** Makes a link for what `checkAsk` allowed, if the target exists. Stores only the token's hash. */
export async function mintUploadLink(
  db: Db,
  who: { agentId: string; tokenId: string; origin: string },
  args: MintArgs,
): Promise<{ url: string; expiresAt: number } | { error: string }> {
  // The target must exist now (the route checks again when the file arrives).
  const item = args.buildId
    ? await db
        .select({ id: items.id })
        .from(items)
        .where(and(eq(items.id, args.buildId), isNull(items.deletedAt)))
        .get()
    : null;
  if (args.buildId && !item) return { error: "No such idea or build (check the build_id with search)." };
  if (args.attemptId) {
    const attempt = await db
      .select({ itemId: attempts.itemId, itemDeleted: items.deletedAt })
      .from(attempts)
      .innerJoin(items, eq(items.id, attempts.itemId))
      .where(eq(attempts.id, args.attemptId))
      .get();
    if (!attempt || attempt.itemDeleted) return { error: "No such attempt (check the attempt_id with get_build)." };
  }
  if (args.twistId) {
    const twist = await db
      .select({ id: twists.id })
      .from(twists)
      .where(and(eq(twists.id, args.twistId), isNull(twists.deletedAt)))
      .get();
    if (!twist) return { error: "No such twist (check the twist_id with list_twists)." };
  }
  const now = Date.now();
  // Spent and lapsed links are tidied as new ones are made.
  await db.delete(uploadLinks).where(lt(uploadLinks.expiresAt, new Date(now - 24 * 3600_000)));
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
  return { url: `${who.origin}${LINK_PATH}${token}`, expiresAt };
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

/** The body, cut off at the cap while it is read. */
async function readCapped(request: Request, limit: number): Promise<Uint8Array | "too-large" | "empty"> {
  const reader = request.body?.getReader();
  if (!reader) return "empty";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return "too-large";
    }
    chunks.push(value);
  }
  if (!total) return "empty";
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/** What the link's agent token may do right now: a revoked or lapsed token, or one that lost the scope, gets nothing. */
async function liveAgent(db: Db, tokenId: string, needs: AgentScope) {
  const row = await db
    .select({ token: agentTokens, agent: agents, user: users })
    .from(agentTokens)
    .innerJoin(agents, eq(agents.id, agentTokens.agentId))
    .innerJoin(users, eq(users.id, agents.ownerId))
    .where(
      and(
        eq(agentTokens.id, tokenId),
        isNull(agentTokens.revokedAt),
        or(isNull(agentTokens.expiresAt), gt(agentTokens.expiresAt, new Date())),
      ),
    )
    .get();
  if (!row || !row.token.scopes.includes(needs)) return null;
  return { user: row.user, agentId: row.agent.id, tokenId: row.token.id, scopes: row.token.scopes };
}

/** PUT /up/:token: takes the one file the link is for. */
export async function receiveUpload(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  if (request.method !== "PUT") {
    return new Response("Send the file with PUT: curl -sS --fail-with-body -T FILE URL\n", {
      status: 405,
      headers: { Allow: "PUT", "Cache-Control": "no-store" },
    });
  }
  const token = new URL(request.url).pathname.slice(LINK_PATH.length);
  if (!token.startsWith(TOKEN_PREFIX) || token.length > 100) return say(404, "That upload link isn't valid.");
  const db = getDb(env.DB);
  const hash = await hashToken(token);
  const link = await db.select().from(uploadLinks).where(eq(uploadLinks.hash, hash)).get();
  if (!link) return say(404, "That upload link isn't valid.");
  const now = Date.now();
  if (link.usedAt || link.tries >= MAX_TRIES) return say(410, "That upload link was already used. Ask for a new one.");
  if (link.expiresAt.getTime() <= now) return say(410, "That upload link has expired. Ask for a new one.");
  const limit = link.kind === "photo" ? MAX_PHOTO_BYTES : MAX_AGENT_FILE_BYTES;
  const megabytes = Math.round(limit / (1024 * 1024));
  if (Number(request.headers.get("content-length") ?? 0) > limit) {
    return say(413, `That file is too large (over ${megabytes} MB).`);
  }
  // One request takes the link: the update changes a row only for the first of any that arrive at once.
  const claimed = await env.DB.prepare(
    "UPDATE upload_links SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ? AND tries < ?",
  )
    .bind(now, link.id, now, MAX_TRIES)
    .run();
  if (!claimed.meta.changes) return say(410, "That upload link was already used. Ask for a new one.");
  const release = () =>
    env.DB.prepare("UPDATE upload_links SET used_at = NULL, tries = tries + 1 WHERE id = ?").bind(link.id).run();
  // A 5xx may come after the write was committed: the link stays spent then, so a retry can't add a second file.
  const UNKNOWN =
    "It may or may not have been added: check the idea or build in the app (or get_build) before asking for a new link, so it isn't added twice.";
  const refuse = async (status = 409, text: string) => {
    if (status < 500) await release();
    // The write may have been committed: don't say "Nothing was added".
    return say(
      status < 500 ? status : 502,
      status < 500 ? text : `${text.replace(" Nothing was added.", "")} ${UNKNOWN}`,
    );
  };
  // Set once the file is handed to the API: an error before that stored nothing, so the link opens again.
  let writing = false;
  try {
    const needs: AgentScope = link.attemptId ? "attempts" : "capture";
    const agent = await liveAgent(db, link.tokenId, needs);
    if (!agent) {
      return say(403, "The token that made this link can't do that any more. Ask for a new link with a valid token.");
    }
    const body = await readCapped(request, limit);
    if (body === "too-large") return await refuse(413, `That file is too large (over ${megabytes} MB).`);
    if (body === "empty") return await refuse(400, "The request had no file in its body. Use curl -T FILE URL.");
    // As the agent: the same API, scopes and attribution as add_file and add_photo.
    const tool: ToolContext = {
      scopes: agent.scopes,
      call: async (path, init = {}) => {
        const headers = new Headers({ Authorization: "Bearer internal", Accept: "application/json" });
        const internal = new Request(`${new URL(request.url).origin}${path}`, {
          method: init.method ?? "GET",
          headers,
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
    const uploaded = await uploadFile(tool, target, info);
    if (!uploaded.ok) return await refuse(uploaded.status, `${uploaded.text} Nothing was added.`);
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
    console.error("upload link failed", error instanceof Error ? error.message : "");
    if (!writing) {
      await release().catch(() => undefined);
      return say(500, "Something went wrong on our side. Nothing was added; try the same link again.");
    }
    return say(500, `Something went wrong on our side. ${UNKNOWN}`);
  }
}
