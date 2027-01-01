import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/outbox.ts and lib/items.ts: an Undo tapped while the delete it undoes is still on its way. What waited in the
 * outbox (a print with its note, a photo, a slicer file) must reach the server all the same, and never go without a word.
 */
vi.mock("../../src/client/lib/idb.ts", () => ({
  openStore: () => ({
    all: async () => [],
    put: async (entry: Entry) => void stored.set(entry.itemId, structuredClone(entry)),
    delete: async (key: string) => void stored.delete(key),
  }),
}));
vi.mock("../../src/client/lib/connection.ts", () => ({
  isOnline: () => true,
  reportReachable: () => undefined,
  reportUnreachable: () => undefined,
  isFlapping: () => false,
  subscribeConnection: () => () => undefined,
}));
vi.mock("../../src/client/lib/previews.ts", () => ({ setPreview: () => undefined }));
vi.mock("../../src/client/lib/read-only.ts", () => ({ canEdit: () => true }));
vi.mock("../../src/client/lib/recent.ts", () => ({ forgetItem: () => undefined }));
/** What a page opened after this one would find. */
const stored = new Map<string, Entry>();
const undo: { tap?: () => unknown } = {};
vi.mock("@/components/ui/Toast", () => ({
  toast: {
    undo: (_words: string, options: { onUndo: () => unknown }) => {
      undo.tap = options.onUndo;
    },
  },
}));
vi.mock("@/lib/couldnt", () => ({ couldnt: () => undefined }));

/** A server 400 ms away (there and back): one build, and what was sent to it. */
const gone = new Set<string>();
const has = new Set<string>();
let slow = 0;
let fail: (method: string, path: string) => number | undefined = () => undefined;
async function server(method: string, path: string, json?: { id?: string }) {
  await new Promise((resolve) => setTimeout(resolve, 200));
  const failed = fail(method, path);
  const handle = () => {
    if (failed) return failed;
    if (path.endsWith("/restore")) {
      // Harmless for something that isn't deleted, as the Worker has it.
      gone.delete(path.replace("/restore", ""));
      return has.has(path.replace("/restore", "")) ? 200 : 404;
    }
    if (method === "DELETE") {
      if (!has.has(path)) return 404;
      gone.add(path);
      return 204;
    }
    if (gone.has("/items/build")) return 404;
    const what = method === "POST" ? `/attempts/${json?.id}` : path.replace("/api/items/build", "").replace("/api", "");
    // Sent again, something deleted comes back (routes/items.ts and files.ts), except a print.
    if (method === "POST" && gone.has(what)) return 409;
    gone.delete(what);
    has.add(what);
    return 201;
  };
  const status = handle();
  await new Promise((resolve) => setTimeout(resolve, 200));
  // An answer long on its way back, of a restore only.
  if (path.endsWith("/restore") && slow) await new Promise((resolve) => setTimeout(resolve, slow));
  return status;
}
vi.mock("../../src/client/lib/api.ts", () => {
  class ApiError extends Error {
    status: number;
    constructor(status: number) {
      super("boom");
      this.status = status;
    }
  }
  return {
    ApiError,
    notifyReplay: () => undefined,
    wasAnswered: (error: unknown) => error instanceof ApiError && error.status < 500,
    api: async (path: string, init: { method?: string; json?: { id?: string } } = {}) => {
      const status = await server(init.method ?? "GET", path, init.json);
      if (status >= 400) throw new ApiError(status);
      return { item: build, attempt: { id: init.json?.id, itemId: "build" } };
    },
  };
});
class FakeXhr {
  status = 0;
  responseText = "";
  upload = {};
  onload: (() => void) | null = null;
  private url = "";
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  getResponseHeader() {
    return null;
  }
  send() {
    void server("PUT", this.url).then((status) => {
      this.status = status;
      this.responseText = JSON.stringify({ photo: { id: "photo", itemId: "build" }, attempt: { id: "print" } });
      this.onload?.();
    });
  }
}

const build = { id: "build", stage: "building", title: "Tugboat", note: "", photos: [], attempts: [], createdAt: 1 };
type Entry = { itemId: string; photos: unknown[]; queuedAt: number; [key: string]: unknown };
const outboxPath = "../../src/client/lib/outbox.ts";
const { outbox } = (await import(outboxPath)) as {
  outbox: {
    add(entry: Entry): Promise<void>;
    remove(itemId: string): unknown;
    restore(entry: Entry, back: boolean, deleted?: Promise<unknown>): void;
    removePhoto(id: string): { itemId: string; photo: unknown };
    restorePhoto(itemId: string, photo: unknown): void;
    removeFile(attemptId: string): { itemId: string; file: unknown };
    restoreFile(itemId: string, file: unknown): void;
    getSnapshot(): { entries: Entry[] };
    handlers: Record<string, (...args: never[]) => void>;
  };
};
const itemsPath = "../../src/client/lib/items.ts";
const { deleteItem } = (await import(itemsPath)) as { deleteItem: (client: QueryClient, item: unknown) => void };

const print = {
  id: "print",
  outcome: "failed",
  printedAt: 1,
  note: "Let go of the plate at layer 40",
  failureTags: [],
  successNotes: [],
  settings: {},
  createdBy: "u",
  createdAt: 1,
};
const photo = {
  id: "photo",
  processed: { large: new Blob(["l"]), thumb: new Blob(["t"]), width: 1, height: 1, color: "#000000", takenAt: null },
};
const file = { id: "file", attemptId: "print", name: "hull.3mf", size: 1, plate: 1, plateCount: 1, prefill: {} };
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const live = (path: string) => has.has(path) && !gone.has(path);
const refused = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  stored.clear();
  slow = 0;
  gone.clear();
  has.clear();
  has.add("/items/build");
  fail = () => undefined;
  refused.mockClear();
  outbox.handlers = { writeRefused: refused as never };
});
afterEach(async () => {
  outbox.remove("build");
  fail = () => undefined;
  await wait(5 * 60_000);
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a build deleted with a print waiting to be sent", () => {
  /** The print's first try is answered 500, so it waits; the build is deleted, and undone `ms` later. */
  const undoneAfter = async (ms: number) => {
    fail = (method) => (method === "POST" ? 500 : undefined);
    await outbox.add({ itemId: "build", attempts: [print], photos: [], queuedAt: 1 });
    await wait(500);
    fail = () => undefined;
    deleteItem(new QueryClient(), { ...build, pending: false });
    await wait(ms);
    void undo.tap?.();
  };

  it.each([0, 150, 300, 1000])("keeps it with an Undo %i ms after the delete", async (ms) => {
    await undoneAfter(ms);
    await wait(60_000);
    expect(live("/items/build")).toBe(true);
    expect(live("/attempts/print")).toBe(true);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("has it on the device from the tap on, and lets other builds' prints go while the delete hangs", async () => {
    await undoneAfter(0);
    await wait(10);
    expect(gone.has("/items/build")).toBe(false);
    expect(stored.get("build")).toMatchObject({ back: expect.any(Number), attempts: [{ note: print.note }] });
    await wait(60_000);
    expect(stored.size).toBe(0);

    fail = (method) => (method === "POST" ? 500 : undefined);
    await outbox.add({ itemId: "build", attempts: [{ ...print, id: "second" }], photos: [], queuedAt: 1 });
    await wait(500);
    fail = () => undefined;
    let answer: (value?: unknown) => void = () => undefined;
    const hanging = new Promise((resolve) => {
      answer = resolve;
    });
    outbox.restore(outbox.remove("build") as Entry, true, hanging);
    await outbox.add({ itemId: "other", attempts: [{ ...print, id: "elsewhere" }], photos: [], queuedAt: 2 });
    await wait(60_000);
    expect(live("/attempts/elsewhere")).toBe(true);
    expect(live("/attempts/second")).toBe(false);
    answer();
    await wait(60_000);
    expect(live("/attempts/second")).toBe(true);
  });

  it("keeps it on the device, and says so, while the server won't bring the build back", async () => {
    await undoneAfter(150);
    fail = (_method, path) => (path.endsWith("/restore") ? 404 : undefined);
    await wait(60_000);
    expect(outbox.getSnapshot().entries[0]?.attempts).toHaveLength(1);
    expect(refused).toHaveBeenCalledTimes(1);
    fail = () => undefined;
    await wait(5 * 60_000);
    expect(live("/attempts/print")).toBe(true);
  });

  it("keeps it when the delete's answer is lost", async () => {
    fail = (method) => (method === "POST" ? 500 : undefined);
    await outbox.add({ itemId: "build", attempts: [print], photos: [], queuedAt: 1 });
    await wait(500);
    // It lands, and the answer is an error.
    fail = (method, path) => {
      if (method !== "DELETE") return undefined;
      gone.add(path);
      return 503;
    };
    deleteItem(new QueryClient(), { ...build, pending: false });
    await wait(150);
    void undo.tap?.();
    await wait(60_000);
    expect(live("/attempts/print")).toBe(true);
  });

  it("keeps it when its own send meets the deleted build", async () => {
    await outbox.add({ itemId: "build", attempts: [print], photos: [], queuedAt: 1 });
    // The delete overtakes the send.
    fail = (method, path) => (method === "POST" && path.endsWith("/attempts") ? 404 : undefined);
    gone.add("/items/build");
    outbox.remove("build");
    outbox.restore({ itemId: "build", attempts: [print], photos: [], queuedAt: 1 }, true);
    await wait(500);
    fail = () => undefined;
    await wait(60_000);
    expect(live("/attempts/print")).toBe(true);
  });

  // The first Undo is sent 400 ms in and answered at 800: the second delete's answer comes after that, or before it.
  it.each([0, 1000])(
    "keeps it when it is deleted and undone again before the first Undo is answered (%i ms late)",
    async (ms) => {
      await undoneAfter(0);
      await wait(450);
      // The first Undo's answer takes long enough for a second delete to be over before it.
      slow = ms;
      deleteItem(new QueryClient(), { ...build, pending: false });
      await wait(10);
      void undo.tap?.();
      await wait(60_000);
      expect(live("/items/build")).toBe(true);
      expect(live("/attempts/print")).toBe(true);
    },
  );

  it("keeps it when the first Undo is from before a reload", async () => {
    vi.resetModules();
    const { outbox: reloaded } = (await import(outboxPath)) as { outbox: typeof outbox };
    gone.add("/items/build");
    // The first Undo of the earlier visit, were they counted from one.
    await reloaded.add({ itemId: "build", attempts: [print], photos: [], queuedAt: 1, back: 1 });
    await wait(300);
    // Its restore has landed and the answer is on its way: deleted there again, and undone.
    const removed = reloaded.remove("build") as Entry;
    gone.add("/items/build");
    reloaded.restore(removed, true);
    await wait(60_000);
    expect(live("/items/build")).toBe(true);
    expect(live("/attempts/print")).toBe(true);
  });

  it("stays deleted when it is deleted again while the Undo is on its way", async () => {
    await undoneAfter(0);
    await wait(500);
    deleteItem(new QueryClient(), { ...build, pending: false });
    await wait(60_000);
    expect(live("/items/build")).toBe(false);
  });
});

describe("an Undo while the outbox's own delete is on its way", () => {
  // Removed while its upload is on its way: the outbox deletes it there as that lands, 400 ms on.
  it("keeps a photo", async () => {
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    await wait(100);
    const removed = outbox.removePhoto("photo");
    await wait(500);
    outbox.restorePhoto(removed.itemId, removed.photo);
    await wait(60_000);
    expect(live("/photos/photo")).toBe(true);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("keeps a slicer file", async () => {
    has.add("/attempts/print");
    await outbox.add({ itemId: "build", files: [file], photos: [], queuedAt: 1 });
    await wait(100);
    const removed = outbox.removeFile("print");
    await wait(500);
    outbox.restoreFile(removed.itemId, removed.file);
    await wait(60_000);
    expect(live("/attempts/print/file")).toBe(true);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });
});
