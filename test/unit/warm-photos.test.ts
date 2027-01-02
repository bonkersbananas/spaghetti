import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { warmPhotosFor } from "../../src/client/lib/warm-photos.ts";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("fetches the picture a card leads with, also when it is neither the build's own nor the newest", async () => {
  const fetched: string[] = [];
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("window", {});
  vi.stubGlobal("fetch", async (url: string) => {
    fetched.push(url);
    return new Response("");
  });
  const photo = (id: string, attemptId: string | null, createdAt: number, fromPrinter = false) => ({
    id,
    attemptId,
    createdAt,
    fromPrinter,
    needsResize: false,
  });
  const item = {
    coverPhotoId: null,
    attempts: [
      { id: "a1", outcome: "success" },
      { id: "a2", outcome: "success" },
    ],
    photos: [photo("own", null, 1), photo("taken", "a1", 2), photo("frame", "a2", 3, true)],
  };
  warmPhotosFor(["items", "list", "building"], [item]);
  await vi.advanceTimersByTimeAsync(2000);
  expect(fetched).toEqual(["/api/photos/taken/thumb", "/api/photos/frame/thumb"]);
});
