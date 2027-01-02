import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/outbox.ts and lib/items.ts: an Undo tapped while the delete it undoes is still on its way. What waited in the
 * outbox (a print with its note, a photo, a slicer file) must reach the server all the same, and never go without a word.
 */
vi.mock("../../src/client/lib/idb.ts", () => ({
  openStore: () => ({
    all: async () => [...stored.values()],
    put: async (entry: Entry) => void stored.set(entry.itemId, structuredClone(entry)),
    delete: async (key: string) => void stored.delete(key),
  }),
}));
let online = true;
vi.mock("../../src/client/lib/connection.ts", () => ({
  isOnline: () => online,
  reportReachable: () => undefined,
  reportUnreachable: () => undefined,
  isFlapping: () => false,
  subscribeConnection: () => () => undefined,
}));
vi.mock("../../src/client/lib/previews.ts", () => ({ setPreview: () => undefined }));
vi.mock("../../src/client/lib/read-only.ts", () => ({ canEdit: () => true }));
vi.mock("../../src/client/lib/recent.ts", () => ({
  forgetItem: () => undefined,
  itemName: (item: { title: string | null; note: string }) => item.title ?? item.note,
}));
/** An import takes real time, which the tests' clock doesn't wait for. */
const realTimeout = setTimeout;
const imported = () => new Promise((resolve) => realTimeout(resolve, 20));
/** What a page opened after this one would find. */
const stored = new Map<string, Entry>();
/** What the page said. */
const said: string[] = [];
const undo: { tap?: () => unknown } = {};
vi.mock("@/components/ui/Toast", () => ({
  toast: {
    undo: (_words: string, options: { onUndo: () => unknown }) => {
      undo.tap = options.onUndo;
    },
    error: (words: string) => void said.push(words),
    message: () => undefined,
  },
}));
vi.mock("@/lib/couldnt", () => ({ couldnt: () => undefined }));

/** A server 400 ms away (there and back): one build, and what was sent to it. */
const gone = new Set<string>();
const has = new Set<string>();
let slow = 0;
/** The build an idea was moved into by the other person. */
let movedTo: string | undefined;
let patched: (json: unknown) => void = () => undefined;
let finished: (json: unknown) => void = () => undefined;
/** What the server's list answers. */
let listing: unknown[] = [];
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
    if (method === "GET") return path === "/items/build" && gone.has(path) ? 404 : 200;
    if (path.includes("/items/build") && gone.has("/items/build")) return 404;
    const made = path === "/items" ? "/items" : "/attempts";
    const what = method === "POST" ? `${made}/${json?.id}` : path.replace("/api/items/build", "").replace("/api", "");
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
      if (init.method === "PATCH" || path.endsWith("/moved-words")) patched(init.json);
      if (path.endsWith("/finish")) finished(init.json);
      const status = await server(init.method ?? "GET", path, init.json);
      if (status >= 400) throw new ApiError(status);
      return {
        items: listing,
        item: { ...build, id: movedTo ?? init.json?.id ?? path.split("/")[2] },
        attempt: { id: init.json?.id, itemId: path.split("/")[2] },
      };
    },
  };
});
/** The keys the uploads went under. */
const keys: string[] = [];
/** Answers the server remembers by key: it repeats them, and does nothing. */
const remembered = new Map<string, number>();
class FakeXhr {
  status = 0;
  responseText = "";
  upload = {};
  onload: (() => void) | null = null;
  private url = "";
  private key = "";
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    if (name !== "Idempotency-Key") return;
    this.key = value;
    keys.push(value);
  }
  getResponseHeader() {
    return String(remembered.has(this.key));
  }
  send() {
    const known = remembered.get(this.key);
    if (known) {
      this.status = known;
      this.responseText = JSON.stringify({ photo: { id: "photo", itemId: "build" } });
      setTimeout(() => this.onload?.(), 400);
      return;
    }
    void server("PUT", this.url).then((status) => {
      this.status = status;
      this.responseText = JSON.stringify({ photo: { id: "photo", itemId: "build" }, attempt: { id: "print" } });
      this.onload?.();
    });
  }
}

/** Its request is answered when the test says so. */
class SlowXhr extends FakeXhr {
  static answer?: (status: number) => void;
  override send() {
    SlowXhr.answer = (status) => {
      this.status = status;
      this.responseText = JSON.stringify({ photo: { id: "photo", itemId: "build" } });
      this.onload?.();
    };
  }
}

const build = { id: "build", stage: "building", title: "Tugboat", note: "", photos: [], attempts: [], createdAt: 1 };
type Entry = { itemId: string; photos: unknown[]; queuedAt: number; [key: string]: unknown };
const outboxPath = "../../src/client/lib/outbox.ts";
const { outbox } = (await import(outboxPath)) as {
  outbox: {
    add(entry: Entry): Promise<void>;
    addFinish(itemId: string, finish: object): Promise<void>;
    remove(itemId: string): unknown;
    restore(removed: unknown): void;
    pickUp(): Promise<void>;
    held: Map<string, unknown>;
    removePhoto(id: string): unknown;
    removeAttempt(id: string): unknown;
    updatePending(id: string, changes: object): boolean;
    updatePendingAttempt(id: string, changes: object): boolean;
    removeFile(attemptId: string): unknown;
    getSnapshot(): { entries: Entry[] };
    handlers: Record<string, (...args: never[]) => void>;
  };
};
// Loaded as it is needed: here before, as an import takes real time, which the tests' clock doesn't wait for.
const imagesPath = "../../src/client/lib/images.ts";
const latePath = "../../src/client/lib/outbox-late.ts";
await import(latePath);
const itemsPath = "../../src/client/lib/items.ts";
const { connectOutbox, deleteItem, ideasQuery } = (await import(itemsPath)) as {
  connectOutbox: (client: QueryClient) => void;
  deleteItem: (client: QueryClient, item: unknown) => void;
  ideasQuery: { queryKey: string[]; queryFn: () => Promise<unknown[]> };
};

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
  said.length = 0;
  slow = 0;
  movedTo = undefined;
  keys.length = 0;
  remembered.clear();
  patched = () => undefined;
  finished = () => undefined;
  online = true;
  listing = [];
  gone.clear();
  has.clear();
  has.add("/items/build");
  fail = () => undefined;
  refused.mockClear();
  outbox.handlers = { writeRefused: refused as never };
});
afterEach(async () => {
  outbox.remove("build");
  // The next test uses the same ids, at an earlier time.
  outbox.held.clear();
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

  it("has it on the device from the tap on", async () => {
    await undoneAfter(0);
    await wait(10);
    expect(gone.has("/items/build")).toBe(false);
    expect(stored.get("build")).toMatchObject({ attempts: [{ note: print.note }] });
    await wait(60_000);
    expect(stored.size).toBe(0);
  });

  it("lets other builds' prints go while the server fails its delete", async () => {
    await outbox.add({ itemId: "build", attempts: [print], photos: [], queuedAt: 1 });
    fail = (method) => (method === "DELETE" ? 500 : undefined);
    deleteItem(new QueryClient(), { ...build, pending: false });
    await outbox.add({ itemId: "other", attempts: [{ ...print, id: "elsewhere" }], photos: [], queuedAt: 2 });
    await wait(10_000);
    expect(live("/attempts/elsewhere")).toBe(true);
    fail = () => undefined;
    await wait(60_000);
    expect(live("/items/build")).toBe(false);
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
      if (method !== "DELETE" || gone.has(path)) return undefined;
      gone.add(path);
      return 503;
    };
    deleteItem(new QueryClient(), { ...build, pending: false });
    await wait(150);
    void undo.tap?.();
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
    outbox.restore(removed);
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
    outbox.restore(removed);
    await wait(60_000);
    expect(live("/attempts/print/file")).toBe(true);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });
});

describe("an Undo the server can't take yet", () => {
  const saved = { ...build, stage: "idea", title: "Cable chain" };
  const listed = (client: QueryClient) =>
    (client.getQueryData(["items", "list", "ideas"]) as unknown[] | undefined)?.length;
  const failing = async (client: QueryClient) => {
    // In the list only, as on the Ideas page: its own page was never opened.
    client.setQueryData(ideasQuery.queryKey, [saved]);
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    deleteItem(client, { ...saved, pending: false });
    await wait(1500);
    fail = (_method, path) => (path.endsWith("/restore") ? 500 : undefined);
    void undo.tap?.();
  };

  it("has the idea back on screen at once, and keeps it there through a read that doesn't have it", async () => {
    const client = new QueryClient();
    await failing(client);
    expect(listed(client)).toBe(1);
    // The server still has it as deleted.
    await vi.waitFor(async () => expect(await client.fetchQuery({ ...ideasQuery, staleTime: 0 })).toHaveLength(1));
  });

  it("says so once, a few seconds on, and not when it got through", async () => {
    await failing(new QueryClient());
    await wait(4000);
    expect(said).toEqual([]);
    await wait(60_000);
    expect(said).toEqual(["Couldn't bring it back yet"]);
    fail = () => undefined;
    await wait(5 * 60_000);
    expect(live("/photos/photo")).toBe(true);
    expect(live("/items/build")).toBe(true);

    await outbox.add({ itemId: "build", photos: [{ ...photo, id: "next" }], queuedAt: 1 });
    deleteItem(new QueryClient(), { ...saved, pending: false });
    await wait(1500);
    void undo.tap?.();
    await wait(60_000);
    expect(said).toHaveLength(1);
  });
});

describe("a delete with something waiting", () => {
  it("is tried again when it is refused or gets no answer, and brings nothing back by itself", async () => {
    const tried: string[] = [];
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    fail = (method, path) => {
      tried.push(`${method} ${path}`);
      return method === "DELETE" && tried.length < 5 ? 429 : undefined;
    };
    deleteItem(new QueryClient(), { ...build, pending: false });
    await wait(5 * 60_000);
    expect(live("/items/build")).toBe(false);
    expect(tried.filter((one) => one.includes("restore"))).toEqual([]);
  });
});

describe("what an older version saved on the device", () => {
  const opened = async (entry: Entry) => {
    stored.set(entry.itemId, entry);
    await outbox.pickUp();
    await wait(60_000);
    expect(outbox.getSnapshot().entries).toEqual([]);
    expect(stored.size).toBe(0);
  };
  const create = { title: "Cable chain", note: "", createdAt: 1, createdBy: "u" };
  const sent = { title: "Cable chain", note: "", stage: "idea", tags: [] };
  const { id: _id, ...carried } = print;

  it("loads and goes out from the version of December 31 (d4234257)", async () => {
    await opened({
      itemId: "build",
      attempts: [{ ...print, sent: { id: "print", ...carried } }],
      files: [{ ...file, queuedAt: 1 }],
      photos: [{ ...photo, sendKey: "11111111-1111" }],
      queuedAt: 1,
    });
    for (const path of ["/attempts/print", "/attempts/print/file", "/photos/photo"])
      expect(live(path), path).toBe(true);
    await opened({ itemId: "capture", create: { ...create, sent }, photos: [], queuedAt: 2 });
    expect(live("/items/capture")).toBe(true);
  });

  it("loads, comes back and goes out from the version with `undone` and `back` (1258745a)", async () => {
    gone.add("/items/build");
    await opened({
      itemId: "build",
      back: 1767250000001,
      attempts: [{ ...print, undone: false }],
      photos: [],
      queuedAt: 1,
    });
    expect(live("/items/build")).toBe(true);
    expect(live("/attempts/print")).toBe(true);

    gone.add("/attempts/print");
    await opened({ itemId: "build", attempts: [{ ...print, sent: carried, undone: true }], photos: [], queuedAt: 1 });
    expect(live("/attempts/print")).toBe(true);

    has.add("/items/capture");
    gone.add("/items/capture");
    await opened({ itemId: "capture", create: { ...create, sent, undone: true }, photos: [], queuedAt: 2 });
    expect(live("/items/capture")).toBe(true);
  });

  it("isn't brought back once more by the next page when it was already", async () => {
    gone.add("/items/build");
    fail = (_method, path) => (path.endsWith("/attempts") ? 500 : undefined);
    stored.set("build", { itemId: "build", back: 1, attempts: [print], photos: [], queuedAt: 1 });
    await outbox.pickUp();
    await wait(3000);
    expect(live("/items/build")).toBe(true);
    expect(stored.get("build")).not.toHaveProperty("back");
    expect(stored.get("build")?.asks).toEqual([]);
  });
});

describe("a photo removed while it is being resized", () => {
  it("is never sent", async () => {
    let resizing = false;
    vi.doMock("../../src/client/lib/images.ts", () => ({
      processPhoto: async () => {
        resizing = true;
        await new Promise((resolve) => setTimeout(resolve, 1000));
        return photo.processed;
      },
      UnreadablePhotoError: class extends Error {},
    }));
    await outbox.add({ itemId: "build", photos: [{ id: "big", file: photo.processed.large }], queuedAt: 1 });
    for (let i = 0; i < 50 && !resizing; i++) {
      await wait(10);
      await imported();
    }
    expect(resizing).toBe(true);
    outbox.removePhoto("big");
    await wait(60_000);
    expect(has.has("/photos/big")).toBe(false);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });
});

describe("a request about something in a build, while the build is deleted", () => {
  it('doesn\'t hold up the delete or its Undo, and its "not found" loses nothing', async () => {
    vi.stubGlobal("XMLHttpRequest", SlowXhr);
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    await wait(1000);
    deleteItem(new QueryClient(), { ...build, pending: false });
    await wait(1000);
    expect(live("/items/build")).toBe(false);
    void undo.tap?.();
    await wait(1000);
    expect(live("/items/build")).toBe(true);
    // The first upload is answered as it got there: its build was deleted.
    SlowXhr.answer?.(404);
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    await wait(60_000);
    expect(live("/photos/photo")).toBe(true);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("leaves no photo on the server that was removed after the Undo, while its upload was on its way", async () => {
    vi.stubGlobal("XMLHttpRequest", SlowXhr);
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    await wait(1000);
    deleteItem(new QueryClient(), { ...build, pending: false });
    void undo.tap?.();
    await wait(1000);
    outbox.removePhoto("photo");
    has.add("/photos/photo");
    SlowXhr.answer?.(201);
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    await wait(60_000);
    expect(live("/photos/photo")).toBe(false);
  });
});

describe("an idea brought back while its delete is on its way", () => {
  it("stays in its list when the delete and then the Undo are answered", async () => {
    const client = new QueryClient();
    vi.stubGlobal("document", new EventTarget());
    vi.stubGlobal("window", new EventTarget());
    connectOutbox(client);
    // The others draw what was sent, which needs a page.
    outbox.handlers = { settled: outbox.handlers.settled as never };
    const saved = { ...build, stage: "idea", note: "Tugboat" };
    client.setQueryData(ideasQuery.queryKey, [saved]);
    listing = [saved];
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    deleteItem(client, { ...saved, pending: false });
    await wait(100);
    void undo.tap?.();
    await wait(1000);
    expect(live("/items/build")).toBe(true);
    const read = client.fetchQuery({ ...ideasQuery, staleTime: 0 });
    await wait(1000);
    expect(await read).toHaveLength(1);
  });
});

const HOUR = 60 * 60_000;
const buildsPath = "../../src/client/lib/builds.ts";
/** The page's own handlers, on a client that has the build. */
const page = (saved: object = build) => {
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("window", new EventTarget());
  const client = new QueryClient();
  client.setQueryData(["items", "detail", "build"], saved);
  connectOutbox(client);
  return client;
};

describe("an Undo is always sent, whoever deleted it there", () => {
  it.each([
    ["the delete landed but was answered 500", 0],
    ["and the server has forgotten its key since", 1],
  ])("%s", async (_when, forgotten) => {
    await outbox.add({ itemId: "build", photos: [photo], attempts: [print], queuedAt: 1 });
    let deletes = 0;
    fail = (method) => {
      if (method !== "DELETE") return undefined;
      deletes += 1;
      // It lands all the same, and is "not found" from then on.
      gone.add("/items/build");
      return deletes === 1 ? 500 : 404;
    };
    deleteItem(new QueryClient(), { ...build, pending: false });
    await wait(forgotten ? 5000 : 500);
    void undo.tap?.();
    await wait(60_000);
    for (const path of ["/items/build", "/attempts/print", "/photos/photo"]) expect(live(path), path).toBe(true);
  });

  it("also when the other person deleted it first", async () => {
    await outbox.add({ itemId: "build", photos: [], attempts: [print], queuedAt: 1 });
    gone.add("/items/build");
    deleteItem(new QueryClient(), { ...build, pending: false });
    await wait(3000);
    void undo.tap?.();
    await wait(60_000);
    expect(live("/items/build") && live("/attempts/print")).toBe(true);
  });
});

describe("a delete while another build's photos upload", () => {
  it("goes at once, beside the upload and before the next", async () => {
    vi.stubGlobal("XMLHttpRequest", SlowXhr);
    await outbox.add({ itemId: "other", photos: [1, 2, 3].map((i) => ({ ...photo, id: `p${i}` })), queuedAt: 1 });
    await wait(1000);
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 2 });
    deleteItem(page(), { ...build, pending: false });
    await wait(1000);
    expect(live("/items/build")).toBe(false);
    void undo.tap?.();
    await wait(1000);
    expect(live("/items/build")).toBe(true);
    outbox.remove("other");
    SlowXhr.answer?.(404);
  });
});

describe("a delete asked for hours ago", () => {
  const offline = async () => {
    await outbox.add({ itemId: "build", photos: [], attempts: [print], queuedAt: 1 });
    fail = () => 503;
    deleteItem(page({ ...build }), { ...build, pending: false });
    await wait(3 * HOUR);
  };

  it("isn't carried out when the build is still there: it stays, with what waited in it, and that is said once", async () => {
    await offline();
    fail = () => undefined;
    await wait(5 * 60_000);
    expect(live("/items/build") && live("/attempts/print")).toBe(true);
    expect(said).toEqual(["Tugboat is still here"]);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("says nothing of it when the build was brought back and deleted again since", async () => {
    await offline();
    await undo.tap?.();
    deleteItem(page({ ...build }), { ...build, pending: false });
    fail = () => undefined;
    await wait(5 * 60_000);
    expect(said).toEqual([]);
    expect(live("/items/build")).toBe(false);
  });

  it("is done when the build is gone", async () => {
    await offline();
    gone.add("/items/build");
    fail = () => undefined;
    await wait(5 * 60_000);
    expect(said).toEqual([]);
    expect(live("/attempts/print")).toBe(false);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("still goes for a print whose first save was never confirmed", async () => {
    await outbox.add({ itemId: "build", photos: [], attempts: [print], queuedAt: 1 });
    fail = () => 503;
    await wait(3000);
    outbox.removeAttempt("print");
    await wait(3 * HOUR);
    has.add("/attempts/print");
    fail = () => undefined;
    await wait(5 * 60_000);
    expect(live("/attempts/print")).toBe(false);
  });
});

describe("an idea captured, deleted and undone without a signal", () => {
  it("is in its list once it is sent, and nothing is said of it", async () => {
    const client = page();
    const capture = { ...build, id: "capture", stage: "idea", title: null, pending: true };
    online = false;
    fail = () => 503;
    const create = { title: null, note: "Cable chain", createdAt: 1, createdBy: "u" };
    await outbox.add({ itemId: "capture", create, photos: [], queuedAt: 1 });
    await wait(3000);
    deleteItem(client, capture);
    await wait(500);
    void undo.tap?.();
    await wait(20_000);
    online = true;
    fail = () => undefined;
    listing = [{ ...capture, pending: undefined }];
    for (let i = 0; i < 90 && !live("/items/capture"); i++) await wait(1000);
    expect(live("/items/capture")).toBe(true);
    const read = client.fetchQuery({ ...ideasQuery, staleTime: 0 });
    await wait(1000);
    expect(await read).toHaveLength(1);
    expect(said).toEqual([]);
  });
});

describe("a saved print deleted while something of its build waits", () => {
  const saved = { ...build, attempts: [{ ...print, itemId: "build" }] };
  const printView = { ...print, number: 1, pending: false };

  it("goes through the queue, is tried until it is answered, and comes back with its photo", async () => {
    const { deleteAttempt } = (await import(buildsPath)) as {
      deleteAttempt: (client: QueryClient, itemId: string, attempt: unknown) => void;
    };
    has.add("/attempts/print");
    vi.stubGlobal("XMLHttpRequest", SlowXhr);
    await outbox.add({ itemId: "build", photos: [{ ...photo, attemptId: "print" }], queuedAt: 1 });
    await wait(500);
    let tries = 0;
    fail = (method) => (method === "DELETE" && ++tries === 1 ? 500 : undefined);
    deleteAttempt(page(saved), "build", printView);
    await wait(10_000);
    SlowXhr.answer?.(404);
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    await wait(60_000);
    expect(live("/attempts/print")).toBe(false);
    expect(said).toEqual([]);
    void undo.tap?.();
    await wait(60_000);
    expect(live("/attempts/print") && live("/photos/photo")).toBe(true);
  });

  it('keeps the photo its Undo brought back when the upload before it is answered "not found"', async () => {
    has.add("/attempts/print");
    vi.stubGlobal("XMLHttpRequest", SlowXhr);
    await outbox.add({ itemId: "build", photos: [{ ...photo, attemptId: "print" }], queuedAt: 1 });
    await wait(500);
    outbox.restore(outbox.removeAttempt("print"));
    await wait(5000);
    SlowXhr.answer?.(404);
    vi.stubGlobal("XMLHttpRequest", FakeXhr);
    await wait(60_000);
    expect(live("/photos/photo")).toBe(true);
  });
});

describe("what was typed for a build the other person deleted", () => {
  it("is tried again two minutes later, and then dropped with a word that names the build, once", async () => {
    const client = page();
    await outbox.add({ itemId: "build", attempts: [print], photos: [photo, { ...photo, id: "second" }], queuedAt: 1 });
    gone.add("/items/build");
    client.setQueryData(["items", "detail", "build"], null);
    await wait(100_000);
    expect(outbox.getSnapshot().entries).toMatchObject([{ attempts: [{ note: print.note }], photos: [{}, {}] }]);
    expect(said).toEqual([]);
    await wait(60_000);
    expect(outbox.getSnapshot().entries).toEqual([]);
    expect(said).toEqual(["Couldn't add that to Tugboat"]);
  });

  it("is added after all when the other person taps Undo seconds later", async () => {
    page();
    gone.add("/items/build");
    await outbox.add({ itemId: "build", attempts: [print], photos: [photo], queuedAt: 1 });
    await wait(5000);
    for (const key of keys) remembered.set(key, 404);
    gone.delete("/items/build");
    await wait(3 * 60_000);
    expect(live("/attempts/print") && live("/photos/photo")).toBe(true);
    expect(said).toEqual([]);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("also a photo alone, under a new key", async () => {
    page();
    gone.add("/items/build");
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    await wait(5000);
    for (const key of keys) remembered.set(key, 404);
    const kept = stored.get("build") as { refused?: object; photos: { sendKey?: string }[] };
    expect(kept.refused).toEqual({ "photo:photo": expect.any(Number) });
    expect(keys).not.toContain(kept.photos[0]?.sendKey);
    gone.delete("/items/build");
    await wait(3 * 60_000);
    expect(live("/photos/photo")).toBe(true);
  });

  it("also when the second answer was lost, the build came back after it, and the server repeats it", async () => {
    page();
    gone.add("/items/build");
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    await wait(5000);
    const second = (stored.get("build") as { photos: { sendKey: string }[] }).photos[0]?.sendKey as string;
    remembered.set(second, 404);
    gone.delete("/items/build");
    await wait(3 * 60_000);
    expect(live("/photos/photo")).toBe(true);
    expect(said).toEqual([]);
  });
});

describe("words typed while a new idea's edits are on their way", () => {
  it("reach the server too", async () => {
    const sent: unknown[] = [];
    patched = (json) => void sent.push(json);
    const create = { title: null, note: "Cable", createdAt: 1, createdBy: "u" };
    await outbox.add({ itemId: "capture", create, photos: [], queuedAt: 1 });
    await wait(100);
    outbox.updatePending("capture", { note: "Cable chain" });
    await wait(500);
    outbox.updatePending("capture", { note: "Cable chain for the desk" });
    await wait(5000);
    expect(sent).toEqual([{ note: "Cable chain" }, { note: "Cable chain for the desk" }]);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });
});

describe("words typed on while a save is on its way, for something the other person then deletes", () => {
  const capture = { title: null, note: "Cable", createdAt: 1, createdBy: "u" };

  it("an idea: says that they couldn't be added", async () => {
    page();
    fail = (method) => (method === "POST" ? 500 : undefined);
    await outbox.add({ itemId: "capture", create: capture, photos: [], queuedAt: 1 });
    await wait(100);
    outbox.updatePending("capture", { note: "Cable chain for the desk" });
    // It had landed, and is deleted before the next try.
    has.add("/items/capture");
    gone.add("/items/capture");
    fail = () => undefined;
    await wait(3 * 60_000);
    expect(outbox.getSnapshot().entries).toEqual([]);
    expect(said).toEqual(["Couldn't add that to Cable chain for the desk"]);
  });

  it("an idea nothing was typed into since: says nothing, as its words are in Deleted", async () => {
    page();
    has.add("/items/capture");
    gone.add("/items/capture");
    await outbox.add({ itemId: "capture", create: capture, photos: [], queuedAt: 1 });
    await wait(3 * 60_000);
    expect(outbox.getSnapshot().entries).toEqual([]);
    expect(said).toEqual([]);
  });

  it("a print: says that they couldn't be added", async () => {
    page();
    await outbox.add({ itemId: "build", attempts: [print], photos: [], queuedAt: 1 });
    await wait(100);
    outbox.updatePendingAttempt("print", { note: "Let go at layer 40, the plate was cold" });
    fail = (method, path) => {
      if (method !== "PATCH") return undefined;
      gone.add(path);
      return 404;
    };
    await wait(3 * 60_000);
    expect(outbox.getSnapshot().entries).toEqual([]);
    expect(said).toEqual(["Couldn't add that to Tugboat"]);
  });
});

describe("words typed while the edits before them are on their way", () => {
  const capture = { title: null, note: "Cable", createdAt: 1, createdBy: "u" };

  it("go to the build too when the idea was moved into one", async () => {
    const sent: { note?: string }[] = [];
    patched = (json) => void sent.push(json as { note?: string });
    movedTo = "build";
    await outbox.add({ itemId: "capture", create: capture, photos: [], queuedAt: 1 });
    await wait(100);
    outbox.updatePending("capture", { note: "Cable chain" });
    for (let i = 0; i < 20 && !sent.length; i++) {
      await wait(50);
      await imported();
    }
    outbox.updatePending("capture", { note: "Cable chain for the desk" });
    await wait(5000);
    expect(sent.map(({ note }) => note)).toEqual(["Cable chain", "Cable chain for the desk"]);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it.each([401, 429])("are sent again when the server answers %i", async (status) => {
    const sent: unknown[] = [];
    patched = (json) => void sent.push(json);
    fail = (method) => (method === "PATCH" && sent.length === 1 ? status : undefined);
    await outbox.add({ itemId: "capture", create: capture, photos: [], queuedAt: 1 });
    await wait(100);
    outbox.updatePending("capture", { note: "Cable chain" });
    await wait(3 * 60_000);
    expect(sent).toEqual([{ note: "Cable chain" }, { note: "Cable chain" }]);
  });
});

describe("a second thing dropped for the same build, later", () => {
  it("is said too", async () => {
    page();
    gone.add("/items/build");
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    await wait(3 * 60_000);
    await outbox.add({ itemId: "build", attempts: [print], photos: [], queuedAt: 1 });
    await wait(3 * 60_000);
    expect(said).toEqual(["Couldn't add that to Tugboat", "Couldn't add that to Tugboat"]);
  });
});

describe("a delete asked for hours ago that had landed, its answer lost", () => {
  const landed = async (client: QueryClient) => {
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 1 });
    await wait(50);
    fail = () => 503;
    deleteItem(client, { ...build, stage: "idea", pending: false });
    gone.add("/items/build");
    await wait(3 * HOUR);
  };

  it("sends the photo that waited once the other person has brought the build back", async () => {
    await landed(page());
    // What its upload met while the build was deleted, its answer lost.
    for (const key of keys) remembered.set(key, 404);
    gone.delete("/items/build");
    fail = () => undefined;
    await wait(5 * 60_000);
    expect(said).toEqual(["Tugboat is still here"]);
    expect(live("/photos/photo")).toBe(true);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("leaves a photo removed that had landed, and that the other person removed since", async () => {
    await landed(page());
    for (const key of keys) remembered.set(key, 201);
    has.add("/photos/photo");
    gone.add("/photos/photo");
    gone.delete("/items/build");
    fail = () => undefined;
    await wait(5 * 60_000);
    expect(live("/photos/photo")).toBe(false);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("lists it again when it is brought back after that", async () => {
    const client = page({ ...build, stage: "idea" });
    await landed(client);
    fail = () => undefined;
    await wait(5 * 60_000);
    gone.delete("/items/build");
    listing = [{ ...build, stage: "idea" }];
    const read = client.fetchQuery({ ...ideasQuery, staleTime: 0 });
    await wait(1000);
    expect(await read).toHaveLength(1);
  });
});

describe("a device that can't keep what waits", () => {
  const told = vi.fn();
  let room: { mockRestore(): void };
  const capture: Entry = {
    itemId: "capture",
    create: { title: null, note: "Cable", createdAt: 1, createdBy: "u" },
    photos: [],
    queuedAt: 1,
  };
  beforeEach(() => {
    told.mockClear();
    outbox.handlers.unkept = told as never;
    room = vi.spyOn(stored, "set").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
  });
  afterEach(() => outbox.remove("capture"));

  it("sends it from memory, and says nothing", async () => {
    await outbox.add(capture);
    await wait(20_000);
    expect(live("/items/capture")).toBe(true);
    expect(told.mock.calls.flat()).not.toContain(true);
  });

  it("says it once after ten seconds unsent, and no more once it is sent", async () => {
    fail = () => 500;
    await outbox.add(capture);
    await wait(9000);
    expect(told).not.toHaveBeenCalled();
    await wait(60_000);
    expect(told.mock.calls).toEqual([[true]]);
    fail = () => undefined;
    await wait(60_000);
    expect(live("/items/capture")).toBe(true);
    expect(told.mock.calls).toEqual([[true], [false]]);
  });

  it("says nothing when only its notes on a photo don't fit: the photo is on the device", async () => {
    room.mockRestore();
    fail = (_method, path) => (path.includes("/photos/") ? 503 : undefined);
    const raw = { id: "photo", file: new Blob(["raw"]) };
    vi.doMock("../../src/client/lib/images.ts", () => ({
      processPhoto: async () => photo.processed,
      UnreadablePhotoError: Error,
    }));
    await import(imagesPath);
    await outbox.add({ itemId: "build", photos: [raw], queuedAt: 1 });
    room = vi.spyOn(stored, "set").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await wait(30_000);
    expect(keys.length).toBeGreaterThan(0);
    expect(stored.get("build")?.photos).toEqual([raw]);
    expect(told.mock.calls.flat()).not.toContain(true);
    room.mockRestore();
    await wait(60_000);
    expect(stored.get("build")?.photos).toEqual([expect.objectContaining({ sendKey: expect.any(String) })]);
    room = vi.spyOn(stored, "set").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    // What the person adds since is another matter.
    await outbox.add({ itemId: "build", photos: [{ ...photo, id: "second" }], queuedAt: 2 });
    await wait(11_000);
    expect(told.mock.calls.flat()).toContain(true);
  });

  it("says it at once without a signal, also for a print's finish, and keeps it once there is room", async () => {
    online = false;
    fail = () => 503;
    const finish = {
      attemptId: "print",
      outcome: "success",
      finishedAt: 1,
      note: "",
      failureTags: [],
      successNotes: [],
    };
    await outbox.add({ itemId: "build", finishes: [finish], photos: [], queuedAt: 1 });
    expect(told.mock.calls).toEqual([[true]]);
    await wait(20_000);
    expect(stored.size).toBe(0);
    room.mockRestore();
    await wait(60_000);
    expect(told.mock.calls).toEqual([[true], [false]]);
    expect(stored.get("build")?.finishes).toEqual([finish]);
  });
});

describe("what changed while the outbox's late code loads", () => {
  const load = () => vi.importActual<Record<string, (...args: unknown[]) => Promise<unknown>>>(latePath);
  /** Queued without a signal, so that the test sends it itself, from the entry as it was. */
  const queued = async (entry: object) => {
    fail = () => 503;
    await outbox.add({ itemId: "build", photos: [], queuedAt: 1, ...entry });
    await wait(1000);
    return outbox.getSnapshot().entries.find((one) => one.itemId === "build") as Entry;
  };

  it("a photo added to the build stays when its slicer file is sent", async () => {
    const before = await queued({ files: [file] });
    await outbox.add({ itemId: "build", photos: [photo], queuedAt: 2 });
    fail = () => undefined;
    void (await load()).uploadFile?.(outbox, before, file);
    await wait(2 * 60_000);
    expect(live("/photos/photo")).toBe(true);
  });

  it("a print's finish answered again goes as it is now", async () => {
    const sent: unknown[] = [];
    const finish = {
      attemptId: "print",
      outcome: "failed",
      finishedAt: 1,
      note: "",
      failureTags: [],
      successNotes: [],
    };
    const before = await queued({ finishes: [finish] });
    await outbox.addFinish("build", { ...finish, outcome: "success" });
    await wait(500);
    finished = (json) => void sent.push(json);
    fail = () => undefined;
    void (await load()).sendFinish?.(outbox, before, finish);
    await wait(1000);
    expect(sent[0]).toMatchObject({ outcome: "success" });
  });
});

// Last, as it loads the outbox anew.
describe("an older version's entry", () => {
  it("waits by itself while the code that reads it can't be loaded: the rest goes, and it goes later", async () => {
    vi.resetModules();
    vi.doMock("../../src/client/lib/outbox-late.ts", () => {
      throw new Error("Failed to fetch dynamically imported module");
    });
    const { outbox: reloaded } = (await import(outboxPath)) as { outbox: typeof outbox };
    gone.add("/items/build");
    stored.set("build", { itemId: "build", back: 1, attempts: [print], photos: [], queuedAt: 1 });
    stored.set("other", { itemId: "other", attempts: [{ ...print, id: "elsewhere" }], photos: [], queuedAt: 2 });
    await reloaded.pickUp();
    for (let i = 0; i < 30 && !live("/attempts/elsewhere"); i++) {
      await wait(1000);
      await imported();
    }
    expect(live("/attempts/elsewhere")).toBe(true);
    expect(stored.get("build")).toMatchObject({ back: 1, attempts: [{ note: print.note }] });
    vi.doUnmock("../../src/client/lib/outbox-late.ts");
    for (let i = 0; i < 60 && stored.size; i++) {
      await wait(10_000);
      await imported();
    }
    expect(live("/items/build") && live("/attempts/print")).toBe(true);
  });
});
