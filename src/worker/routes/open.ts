import { Hono } from "hono";
import { type OpenPart, openName, opensOriginal } from "../../shared/open-link.ts";
import { isStlName, slicedName } from "../../shared/slicing/files.ts";
import { stlTo3mf } from "../../shared/threemf/stl-wrap.ts";
import { getDb } from "../db/index.ts";
import type { AppEnv } from "../env.ts";
import { verifyOpenLink } from "../open-link.ts";
import { fileKey } from "../photos.ts";
import { slicedOut } from "../sliced-out.ts";
import { disposition, liveFile } from "./files.ts";

/** What a live file's part is called and whether there is one to open: its own .3mf (or .stl, wrapped), or a model's sliced file. */
export async function openable(
  c: Parameters<typeof liveFile>[0],
  id: string,
  part: OpenPart,
): Promise<{ name: string; stored: boolean } | null> {
  const row = (await liveFile(c, id))?.row;
  if (!row) return null;
  if (part === "sliced") {
    return row.kind === "model" && row.slice?.status === "sliced" ? { name: slicedName(row.name), stored: true } : null;
  }
  return row.stored && opensOriginal(row.name, row.size) ? { name: row.name, stored: true } : null;
}

/**
 * GET /open/<token>/<name>: the one address that answers with no cookie, for Bambu Studio's own download
 * (decision 0058). The token says which file and until when and is checked first; anything wrong is the same plain
 * 404, so a stranger learns nothing. The file must still be on a live idea, build or twist. Read-only, never cached.
 */
export const openRoutes = new Hono<AppEnv>()
  .use(async (c, next) => {
    c.set("db", getDb(c.env.DB));
    await next();
  })
  .get("/open/:token/:name?", async (c) => {
    const gone = () => c.text("This link has expired or isn't valid.", 404, { "Cache-Control": "no-store" });
    const link = await verifyOpenLink(c.env, c.req.param("token"));
    if (!link) return gone();
    const found = await openable(c, link.id, link.part);
    if (!found) return gone();
    const key = fileKey(link.id, link.part);
    // A sliced file packed before Dec 2 goes with its project settings fixed for Bambu Studio's reader (sliced-out.ts).
    const object = link.part === "sliced" ? await slicedOut(c.env.PHOTOS, key) : await c.env.PHOTOS.get(key);
    if (!object?.body) return gone();
    const length = "length" in object ? object.length : object.size;
    c.header("Cache-Control", "no-store");
    c.header("Content-Type", "application/octet-stream");
    c.header("Content-Disposition", disposition(openName(found.name)));
    const wrapped = link.part === "file" && isStlName(found.name);
    // An .stl goes out as a 3MF made as it is read: its length isn't known beforehand.
    if (!wrapped) c.header("Content-Length", String(length));
    c.header("X-Content-Type-Options", "nosniff");
    c.header("Referrer-Policy", "no-referrer");
    return c.body(wrapped ? stlTo3mf(object.body, length) : object.body);
  });
