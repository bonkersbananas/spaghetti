import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/outbox.ts: an entry that keeps failing on its own account is parked, so the captures queued behind it still
 * go; offline, a sign-out or the platform being down hold up the head as before.
 */
const online = { value: true };
const stored = new Map<string, unknown>();
type Call = { method: string; path: string };
const calls: Call[] = [];
/** Answers by path: a status, or "network" for a request that never got an answer. */
let answer: (call: Call) => number | "network" = () => 200;
const xhrKeys: Array<string | undefined> = [];

vi.mock("../../src/client/lib/idb.ts", () => ({
  openStore: () => ({
    all: async () => [...stored.values()],
    put: async (value: { itemId: string }) => void stored.set(value.itemId, structuredClone(value)),
    delete: async (key: string) => void stored.delete(key),
    get: async (key: string) => stored.get(key),
  }),
}));
vi.mock("../../src/client/lib/connection.ts", () => ({
  isOnline: () => online.value,
  reportReachable: () => undefined,
  reportUnreachable: () => {
    online.value = false;
  },
  subscribeConnection: () => () => undefined,
}));
vi.mock("../../src/client/lib/previews.ts", () => ({ setPreview: () => undefined }));
vi.mock("../../src/client/lib/images.ts", () => ({
  processPhoto: async () => {
    throw new Error("not used");
  },
  UnreadablePhotoError: class extends Error {},
}));
vi.mock("../../src/client/lib/big-upload.ts", () => ({
  discardUpload: async () => undefined,
  dropUpload: async () => undefined,
  isRefusal: () => false,
  setUpload: () => undefined,
  uploadInParts: async () => undefined,
}));
vi.mock("../../src/client/lib/api.ts", async () => {
  class ApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
  return {
    ApiError,
    notifyReplay: () => undefined,
    api: async (path: string, init: { method?: string } = {}) => {
      const call = { method: init.method ?? "GET", path };
      calls.push(call);
      const result = answer(call);
      if (result === "network") {
        online.value = false;
        throw new TypeError("Failed to fetch");
      }
      if (result >= 400) throw new ApiError(result, "boom", "boom");
      if (path.endsWith("/attempts")) return { attempt: { id: "a" } };
      return { item: { id: path.split("/")[2] ?? "x", title: null } };
    },
  };
});

class FakeXhr {
  status = 0;
  responseText = "";
  upload = { onprogress: null as unknown };
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeout: (() => void) | null = null;
  timeout = 0;
  private url = "";
  private key: string | undefined;
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader(name: string, value: string) {
    if (name.toLowerCase() === "idempotency-key") this.key = value;
  }
  getResponseHeader() {
    return null;
  }
  send() {
    const call = { method: "PUT", path: this.url };
    calls.push(call);
    xhrKeys.push(this.key);
    const result = answer(call);
    queueMicrotask(() => {
      if (result === "network") return this.onerror?.();
      this.status = result;
      this.responseText = result < 300 ? JSON.stringify({ photo: { id: this.url.split("/").pop() } }) : "{}";
      this.onload?.();
    });
  }
}

// Imported by a computed path: the outbox reaches the app's components, which this project's tsconfig can't resolve.
const outboxPath = "../../src/client/lib/outbox.ts";
type Entry = { itemId: string; photos: unknown[]; queuedAt: number; [key: string]: unknown };
const { outbox } = (await import(outboxPath)) as {
  outbox: {
    add(entry: Entry): Promise<void>;
    remove(itemId: string): unknown;
    getSnapshot(): { entries: Entry[]; retrying: boolean };
  };
};

const photo = (id: string, extra: object = {}) => ({
  id,
  processed: { large: new Blob(["l"]), thumb: new Blob(["t"]), width: 1, height: 1, color: "#000000", takenAt: null },
  ...extra,
});
const capture = (itemId: string, queuedAt: number, photos = [photo(`${itemId}-p`)]): Entry => ({
  itemId,
  create: { title: null, note: "", createdAt: queuedAt, createdBy: "u" },
  photos,
  queuedAt,
});
const paths = () => calls.map((call) => `${call.method} ${call.path}`);
const entryIds = () => outbox.getSnapshot().entries.map((entry) => entry.itemId);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  online.value = true;
  calls.length = 0;
  xhrKeys.length = 0;
  stored.clear();
  answer = () => 200;
});
afterEach(async () => {
  // Let whatever is waiting finish, so the next test starts with an empty queue.
  answer = () => 200;
  online.value = true;
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  for (const id of entryIds()) outbox.remove(id);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the outbox's head-of-line block", () => {
  it("sends the next capture while the first one's photo is refused every time", async () => {
    answer = (call) => (call.path.includes("/photos/a-p") ? 500 : 200);
    await outbox.add(capture("a", 1));
    await outbox.add(capture("b", 2));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(paths()).toContain("PUT /api/items/b/photos/b-p");
    expect(entryIds()).toEqual(["a"]);
    // Still tried, on its own backoff, and it stays whole in the store.
    const tries = () => calls.filter((c) => c.path.includes("/photos/a-p")).length;
    const before = tries();
    await vi.advanceTimersByTimeAsync(130_000);
    expect(tries()).toBeGreaterThan(before);
    expect(stored.get("a")).toBeTruthy();
    expect(outbox.getSnapshot().retrying).toBe(true);
  });

  it("sends the parked entry once the server takes it, with the key it always had, and nothing doubles", async () => {
    let broken = true;
    answer = (call) => (broken && call.path.includes("/photos/a-p") ? 500 : 200);
    await outbox.add(capture("a", 1));
    await outbox.add(capture("b", 2));
    await vi.advanceTimersByTimeAsync(10_000);
    broken = false;
    await vi.advanceTimersByTimeAsync(70_000);
    expect(entryIds()).toEqual([]);
    const aKeys = calls
      .map((call, i) => [call, i] as const)
      .filter(([call]) => call.path.includes("/photos/a-p"))
      .map(([, i]) => xhrKeys[calls.slice(0, i).filter((c) => c.method === "PUT").length]);
    expect(new Set(aKeys).size).toBe(1);
    expect(aKeys[0]).toBeTruthy();
    // The item was made once more per try at most; each photo went through once on success.
    expect(calls.filter((c) => c.path === "/items/b" || c.path.includes("/photos/b-p")).length).toBeLessThanOrEqual(3);
    expect(outbox.getSnapshot().retrying).toBe(false);
  });

  it("keeps the first entry's own order: its create, then attempt, then photos", async () => {
    answer = (call) => (call.path === "/items/a/attempts" ? 500 : 200);
    await outbox.add({
      ...capture("a", 1, [photo("a-p", { attemptId: "att" })]),
      attempts: [
        {
          id: "att",
          outcome: null,
          printedAt: 1,
          note: "",
          failureTags: [],
          successNotes: [],
          settings: {} as never,
          createdBy: "u",
          createdAt: 1,
        },
      ],
    });
    await outbox.add(capture("b", 2));
    await vi.advanceTimersByTimeAsync(10_000);
    // The photo of the attempt never goes ahead of the attempt, though b's did.
    expect(paths().some((p) => p === "PUT /api/items/a/photos/a-p")).toBe(false);
    expect(paths()).toContain("PUT /api/items/b/photos/b-p");
    expect(entryIds()).toEqual(["a"]);
  });

  it("does not skip ahead while the connection is down", async () => {
    answer = () => "network";
    await outbox.add(capture("a", 1));
    await outbox.add(capture("b", 2));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.every((call) => call.path.includes("/items") && !call.path.includes("/b"))).toBe(true);
    expect(entryIds()).toEqual(["a", "b"]);
  });

  it.each([401, 403, 503])("does not skip ahead on a %i", async (status) => {
    answer = () => status;
    await outbox.add(capture("a", 1));
    await outbox.add(capture("b", 2));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.some((call) => call.path.includes("/b"))).toBe(false);
    expect(calls.length).toBeGreaterThan(3);
  });

  it("parks on a client exception too", async () => {
    // An entry whose request can't be built (a throw before any request).
    const bad = capture("a", 1);
    Object.defineProperty(bad.create, "title", {
      get() {
        throw new Error("cannot read");
      },
      enumerable: true,
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await outbox.add(bad);
    await outbox.add(capture("b", 2));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(paths()).toContain("PUT /api/items/b/photos/b-p");
    expect(entryIds()).toEqual(["a"]);
    quiet.mockRestore();
  });
});
