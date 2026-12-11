import type { AgentScope } from "../../shared/agents.ts";
import type { AttemptFile, Photo } from "../../shared/api.ts";
import type { FileInfo } from "./file.ts";
import type { readAgentImage } from "./image.ts";
import type { LinkReport } from "./upload-links.ts";

/** The upload code add_file, add_photo, capture_idea and upload links share (decision 0097). */

export type LinkKind = "model" | "photo";
export interface MintArgs {
  kind: LinkKind;
  buildId?: string;
  attemptId?: string;
  twistId?: string;
  name?: string;
}

/** What a tool can do: call Spaghetti's own API as the agent (same token, same scopes, same "via"). */
export interface ApiResult {
  ok: boolean;
  status: number;
  json: unknown;
  text: string;
  /** The body of a `binary` call that succeeded. */
  bytes?: Uint8Array;
  contentType?: string;
}
export interface ToolContext {
  call: (
    path: string,
    init?: { method?: string; json?: unknown; form?: FormData; binary?: boolean },
  ) => Promise<ApiResult>;
  /** The token's scopes, for a tool that must know before it fetches anything. */
  scopes: readonly AgentScope[];
  /** Makes one-time upload links for the calling token (upload_link, decision 0097). */
  links?: {
    mint: (args: MintArgs) => Promise<{ url: string; expiresAt: number; token: string } | { error: string }>;
    host: string;
    /** What became of this agent's recent links (check_uploads). */
    report: (only?: { buildId?: string; attemptId?: string; twistId?: string }) => Promise<LinkReport[]>;
    /** The app's own address, for the page a person adds a file on. */
    origin: string;
  };
}

export interface ToolResult {
  text: string;
  isError?: boolean;
  /** Pictures for Claude to look at, as MCP image content. */
  images?: Array<{ data: string; mimeType: string }>;
}

export const failure = (result: ApiResult): ToolResult => {
  const message = (result.json as { error?: { message?: string } } | null)?.error?.message;
  return { text: message ?? `The request failed (${result.status}).`, isError: true };
};

export async function uploadPhoto(
  ctx: ToolContext,
  itemId: string,
  image: ReturnType<typeof readAgentImage>,
  attemptId?: string,
): Promise<{ ok: true; photo: Photo } | { ok: false; text: string; status?: number }> {
  const form = new FormData();
  form.set("width", String(image.width));
  form.set("height", String(image.height));
  // The average color is worked out in the browser; a neutral one stands in until then.
  form.set("color", "#a9a095");
  // The next browser that sees the photo resizes it and replaces the two copies below.
  form.set("needsResize", "1");
  if (attemptId) form.set("attemptId", attemptId);
  // Nothing here can resize: the one image serves as both sizes until a browser does it.
  const file = new File([image.bytes], "photo", { type: image.contentType });
  form.set("large", file);
  form.set("thumb", file);
  const uploaded = await ctx.call(`/api/items/${itemId}/photos/${crypto.randomUUID()}`, { method: "PUT", form });
  if (!uploaded.ok) return { ok: false, text: failure(uploaded).text, status: uploaded.status };
  return { ok: true, photo: (uploaded.json as { photo: Photo }).photo };
}

/** Uploads one model file the way the app does: the same fields, so it looks like a file added in a browser. */
export async function uploadFile(
  ctx: ToolContext,
  target: { path: string; id?: string },
  info: FileInfo,
  /**
   * Puts the file's bytes in the bucket under its id before the route is called (as POST /api/uploads does for a
   * big file), so the request carries no copy of them: one copy of a 25 MB model is held, not four.
   */
  store?: (fileId: string) => Promise<void>,
): Promise<{ ok: true; file: AttemptFile } | { ok: false; text: string; status?: number }> {
  const fileId = crypto.randomUUID();
  const form = new FormData();
  form.set("id", fileId);
  form.set("name", info.name);
  form.set("size", String(info.bytes.length));
  form.set("plate", String(info.plate));
  form.set("plateCount", String(info.plateCount));
  form.set("kind", info.kind);
  form.set("prefill", JSON.stringify(info.prefill));
  if (info.objects.length) form.set("objects", JSON.stringify(info.objects));
  if (info.slicer) form.set("slicer", info.slicer);
  if (info.thumb) form.set("thumb", new File([info.thumb.bytes], "thumb", { type: info.thumb.type }));
  if (store) {
    await store(fileId);
    form.set("uploaded", "1");
  } else form.set("file", new File([info.bytes], info.name));
  const path = target.path.replace(":file", fileId);
  const uploaded = await ctx.call(path, { method: "PUT", form });
  if (!uploaded.ok) return { ok: false, text: failure(uploaded).text, status: uploaded.status };
  const body = uploaded.json as { file?: AttemptFile; attempt?: { file: AttemptFile | null } };
  const file = body.file ?? body.attempt?.file;
  return file ? { ok: true, file } : { ok: false, text: "The file was sent but the answer was unclear.", status: 500 };
}
