import { eq } from "drizzle-orm";
import { type Context, Hono } from "hono";
import type { WrappedStory } from "../../shared/wrapped/document.ts";
import { wrappedIsOn } from "../../shared/wrapped/gate.ts";
import { type KeptVideo, MAX_VIDEO_BYTES, VIDEO_NAME, VIDEO_TYPE } from "../../shared/wrapped/video.ts";
import { wrapped } from "../db/schema.ts";
import type { AppEnv } from "../env.ts";
import { apiError } from "../http.ts";
import { disposition } from "../routes/files.ts";
import { rangeOf } from "./range.ts";

/** Where the story's film is, if that year has a story and it is on: an object without a row, deleted by hand. */
const videoKey = (c: Context<AppEnv>) =>
  c.req.param("year") === "2026" && wrappedIsOn(Date.now()) ? "wrapped/2026.mp4" : null;

const noVideo = (c: Context<AppEnv>) => apiError(c, 404, "not_found", "There is no video for that year.");

/**
 * The year's story: one document, made once and kept in one row, and its film, one object in the bucket. With no row
 * there is no story, and after January 6 there isn't one either, whatever the table and the bucket say. For signed-in
 * people only (auth/scopes.ts); an agent may bring the film, and never see it.
 */
export const wrappedRoutes = new Hono<AppEnv>()
  .get("/:year", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const key = videoKey(c);
    const [[row], video] = key
      ? await Promise.all([
          c.var.db.select({ data: wrapped.data }).from(wrapped).where(eq(wrapped.year, 2026)),
          c.env.PHOTOS.head(key),
        ])
      : [[], null];
    if (!row) return apiError(c, 404, "not_found", "There is no story for that year.");
    return c.json<WrappedStory>({ ...row.data, video: video?.size ?? null });
  })
  /** The film, or the part of it an iPhone asks for. HEAD says how large it is. */
  .get("/:year/video", async (c) => {
    c.header("Cache-Control", "private, no-store");
    const key = videoKey(c);
    const film = key && (await c.env.PHOTOS.head(key));
    if (!film) return noVideo(c);
    c.header("Accept-Ranges", "bytes");
    c.header("ETag", film.httpEtag);
    const part = rangeOf(c.req.header("Range"), film.size);
    if (part === "none") {
      c.header("Content-Range", `bytes */${film.size}`);
      return apiError(c, 416, "invalid", "The video isn't that long.");
    }
    const { offset, length } = part ?? { offset: 0, length: film.size };
    c.header("Content-Type", VIDEO_TYPE);
    c.header("Content-Disposition", disposition(VIDEO_NAME));
    c.header("Content-Length", String(length));
    if (part) c.header("Content-Range", `bytes ${offset}-${offset + length - 1}/${film.size}`);
    if (c.req.method === "HEAD") return c.body(null, part ? 206 : 200);
    // Of the film that was measured: another put in its place meanwhile is another film.
    const object = await c.env.PHOTOS.get(film.key, { range: { offset, length }, onlyIf: { etagMatches: film.etag } });
    if (!object || !("body" in object)) return apiError(c, 409, "conflict", "The video was just replaced. Try again.");
    return c.body(object.body, part ? 206 : 200);
  })
  /** Puts the film there, in place of the one before: the raw MP4 as the body, streamed to the bucket. */
  .put("/:year/video", async (c) => {
    const key = videoKey(c);
    if (!key) return noVideo(c);
    if (c.req.header("Content-Type") !== VIDEO_TYPE) return apiError(c, 415, "invalid", "Only an MP4 is kept here.");
    const length = Number(c.req.header("Content-Length") ?? Number.NaN);
    if (!Number.isSafeInteger(length)) return apiError(c, 411, "invalid", "Say how long the video is.");
    if (length > MAX_VIDEO_BYTES) return apiError(c, 413, "too_large", "That video is over 60 MB.");
    const reader = c.req.raw.body?.getReader();
    // An MP4 says so in its first box, whose name follows its length.
    let head = new Uint8Array();
    while (reader && head.length < 8) {
      const { done, value } = await reader.read();
      if (done) break;
      const longer = new Uint8Array(head.length + value.length);
      longer.set(head);
      longer.set(value, head.length);
      head = longer;
    }
    if (!reader || new TextDecoder("latin1").decode(head.subarray(4, 8)) !== "ftyp") {
      await reader?.cancel();
      return apiError(c, 415, "invalid", "Only an MP4 is kept here.");
    }
    const film = new FixedLengthStream(length);
    const writer = film.writable.getWriter();
    let refused: unknown;
    const keeping = c.env.PHOTOS.put(key, film.readable, { httpMetadata: { contentType: VIDEO_TYPE } }).catch(
      (error) => {
        refused = error;
        // Nobody reads what is sent any more: the sending has to be told, or it waits for ever.
        writer.abort(error).catch(() => {});
        return null;
      },
    );
    let cutOff = false;
    try {
      await writer.write(head);
      for (let sent = head.length; ; ) {
        const next = await reader.read().catch(() => null);
        cutOff = !next || (next.done && sent < length);
        if (!next || next.done) break;
        sent += next.value.length;
        await writer.write(next.value);
      }
      await (cutOff ? writer.abort(new Error("Cut off")) : writer.close());
    } catch {
      // The bucket stopped taking it, and `refused` says why.
      reader.cancel().catch(() => {});
    }
    const kept = await keeping;
    // What was there stays. A film cut off on its way is the sender's to send again; anything else is the bucket's.
    if (!kept) {
      console.error("The film of 2026 Wrapped wasn't kept", refused);
      return cutOff
        ? apiError(c, 400, "invalid", "The video didn't come whole.")
        : apiError(c, 502, "storage", "The video couldn't be stored. Try again.");
    }
    const { size, checksums } = kept;
    return c.json<KeptVideo>({ bytes: size, md5: checksums.toJSON().md5 ?? "" });
  });
