import { piecesStream, studioFile } from "../shared/slicing/studio-file.ts";

/**
 * A model's stored sliced file as it goes out (the open link, the download): one packed before Dec 2 has its project
 * settings' header fixed on the way so Bambu Studio reads them whole (shared/slicing/studio-file.ts); any other goes
 * as it is. `etag` names what is sent: the stored file's, marked when it was fixed.
 */
export async function slicedOut(
  bucket: R2Bucket,
  key: string,
  ifNoneMatch?: string | null,
): Promise<{ body: ReadableStream<Uint8Array> | null; length: number; etag: string; type: string } | null> {
  const head = await bucket.head(key);
  if (!head) return null;
  const type = head.httpMetadata?.contentType ?? "application/octet-stream";
  const tags = (ifNoneMatch ?? "").split(",").map((tag) => tag.trim().replace(/^W\//, ""));
  const fixedTag = studioEtag(head.httpEtag);
  // A copy sent fixed is still good while the stored file is the same (the fix always makes the same bytes of it).
  if (tags.includes(fixedTag)) return { body: null, length: 0, etag: fixedTag, type };
  // Every range is of the file head saw: one sliced again meanwhile fails the read (the download is cut off) rather
  // than mixing two files' bytes under the first one's length and ETag.
  const range = async (from: number, to: number) => {
    const object = await bucket.get(key, {
      range: { offset: from, length: to - from },
      onlyIf: { etagMatches: head.etag },
    });
    if (!object || !("body" in object)) throw new Error("The sliced file changed while it was read.");
    return object;
  };
  // Anything going wrong while deciding (the model sliced again meanwhile, a zip that isn't what it says) sends the
  // stored file whole, as before the fix: never an error.
  let failed = false;
  const fixed = await studioFile(
    head.size,
    async (from, to) => new Uint8Array(await (await range(from, to)).arrayBuffer()),
  ).catch(() => {
    failed = true;
    return null;
  });
  // A copy of the stored bytes is good only when they needed no fix: one sent before the fix gets the fixed file.
  if (!fixed && !failed && tags.includes(head.httpEtag)) return { body: null, length: 0, etag: head.httpEtag, type };
  if (fixed) {
    const stream = piecesStream(fixed.pieces, async (from, to) => (await range(from, to)).body);
    return {
      body: stream.pipeThrough(new FixedLengthStream(fixed.length)),
      length: fixed.length,
      etag: fixedTag,
      type,
    };
  }
  const whole = await bucket.get(key);
  if (!whole) return null;
  return { body: whole.body, length: whole.size, etag: whole.httpEtag, type };
}

/** The ETag of a stored file sent with its settings fixed: another than the stored one's. */
export const studioEtag = (etag: string) => etag.replace(/"$/, '.studio1"');
