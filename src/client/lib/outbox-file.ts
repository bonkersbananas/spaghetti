import { type Attempt, type AttemptResponse, ONE_REQUEST_FILE_BYTES } from "@shared/api";
import { type PendingFile, RetryLater, send } from "./outbox";

/**
 * Sends a slicer file that waited in the outbox: the attempt that has it now, or that it can't be had: "gone" (its
 * attempt is deleted) or "refused". Throws RetryLater for anything else. Loaded with the first file there is to send.
 */
export async function sendFile(pending: PendingFile, retry: () => void): Promise<Attempt | "gone" | "refused"> {
  const big = !!pending.file && pending.file.size > ONE_REQUEST_FILE_BYTES;
  // Its code comes with the first big file.
  const upload = big ? await import("./big-upload") : undefined;
  if (upload && pending.file) {
    const { isRefusal, setUpload, uploadInParts } = upload;
    // A big file goes in parts first (lib/big-upload.ts); the form then says so instead of carrying it.
    try {
      setUpload(pending.id, { fraction: 0, failed: false });
      await uploadInParts({
        id: pending.id,
        part: "file",
        kind: pending.kind ?? "slicer",
        name: pending.name,
        blob: pending.file,
        onProgress: (fraction) => setUpload(pending.id, { fraction, failed: false }),
      });
    } catch (error) {
      // Refused: drop it. Anything else (a 404 from the parts included: only the row's answer says the attempt is
      // gone) waits and tries again by itself, and the card offers a tap.
      if (isRefusal(error)) {
        setUpload(pending.id, null);
        return "refused";
      }
      setUpload(pending.id, { fraction: 0, failed: true, retry });
      throw new RetryLater(error);
    }
  }
  const form = new FormData();
  form.set("id", pending.id);
  form.set("name", pending.name);
  form.set("size", String(pending.size));
  form.set("plate", String(pending.plate));
  form.set("plateCount", String(pending.plateCount));
  if (pending.slicer) form.set("slicer", pending.slicer);
  form.set("prefill", JSON.stringify(pending.prefill));
  if (pending.objects?.length) form.set("objects", JSON.stringify(pending.objects));
  if (pending.kind) form.set("kind", pending.kind);
  if (pending.thumb) form.set("thumb", pending.thumb, "thumb.png");
  if (big) form.set("uploaded", "1");
  else if (pending.file) form.set("file", pending.file, pending.name);
  const response = await send(`/api/attempts/${pending.attemptId}/file`, form, () => undefined);
  const settled = <T>(answer: T) => {
    upload?.setUpload(pending.id, null);
    // Its bytes may be whole on the server with no row to own them.
    void upload?.discardUpload(pending.id);
    return answer;
  };
  if (response.status === 404) return settled("gone");
  // The bytes aren't whole on the server: they go again.
  if (response.status === 409 && big) {
    const body = JSON.parse(response.body || "{}") as { error?: { code?: string } };
    if (body.error?.code === "upload_incomplete") {
      await upload?.dropUpload(pending.id);
      throw new RetryLater();
    }
  }
  if (response.status === 409) return settled("gone");
  if ([400, 413, 415].includes(response.status)) return settled("refused");
  if (response.status < 200 || response.status >= 300) throw new RetryLater(undefined, response.status);
  return settled((JSON.parse(response.body) as AttemptResponse).attempt);
}
