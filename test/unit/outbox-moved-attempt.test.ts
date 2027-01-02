import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/outbox.ts: an attempt whose first send landed while its answer was lost, and which the other phone moved to
 * another build before the retry. The server answers the retry with the attempt where it is now: what was queued
 * behind it (its photos, its finish, its file, edits made meanwhile) keeps going instead of being dropped.
 */
const stored = new Map<string, unknown>();
type Call = { method: string; path: string; json?: Record<string, unknown>; form?: Record<string, string> };
const calls: Call[] = [];
type Answer = { status: number; body?: unknown } | "network";
let answer: (call: Call) => Answer | Promise<Answer> = () => ({ status: 200 });

vi.mock("../../src/client/lib/idb.ts", () => ({
  openStore: () => ({
    all: async () => [...stored.values()],
    put: async (value: { itemId: string }) => void stored.set(value.itemId, structuredClone(value)),
    delete: async (key: string) => void stored.delete(key),
    get: async (key: string) => stored.get(key),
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
    api: async (path: string, init: { method?: string; json?: Record<string, unknown> } = {}) => {
      const call = { method: init.method ?? "GET", path, json: init.json };
      calls.push(call);
      const result = await answer(call);
      if (result === "network") throw new TypeError("Failed to fetch");
      if (result.status >= 400) throw new ApiError(result.status, "boom", "boom");
      return result.body;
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
  open(_method: string, url: string) {
    this.url = url;
  }
  setRequestHeader() {}
  getResponseHeader() {
    return null;
  }
  send(body: FormData) {
    const form: Record<string, string> = {};
    body.forEach((value, name) => {
      if (typeof value === "string") form[name] = value;
    });
    const call = { method: "PUT", path: this.url, form };
    calls.push(call);
    void Promise.resolve(answer(call)).then((result) => {
      if (result === "network") return this.onerror?.();
      this.status = result.status;
      this.responseText = JSON.stringify(result.body ?? {});
      this.onload?.();
    });
  }
}

const outboxPath = "../../src/client/lib/outbox.ts";
type Entry = { itemId: string; photos: unknown[]; queuedAt: number; [key: string]: unknown };
const { outbox } = (await import(outboxPath)) as {
  outbox: {
    add(entry: Entry): Promise<void>;
    remove(itemId: string): unknown;
    restore(removed: unknown): void;
    removeAttempt(attemptId: string): unknown;
    updatePendingAttempt(attemptId: string, changes: Record<string, unknown>): boolean;
    getSnapshot(): { entries: Entry[] };
    handlers: Record<string, (...args: never[]) => void>;
  };
};

// Loaded as it is needed: here before, as an import takes real time, which the tests' clock doesn't wait for.
const latePath = "../../src/client/lib/outbox-late.ts";
await import(latePath);

let n = 0;
const fresh = () => {
  n += 1;
  return { from: `from${n}`, to: `to${n}`, attemptId: `attempt${n}`, photoId: `photo${n}` };
};
const photo = (id: string, attemptId: string) => ({
  id,
  attemptId,
  processed: { large: new Blob(["l"]), thumb: new Blob(["t"]), width: 1, height: 1, color: "#000000", takenAt: null },
});
const logged = (itemId: string, attemptId: string, photoId: string): Entry => ({
  itemId,
  attempts: [
    {
      id: attemptId,
      outcome: null,
      printedAt: 1,
      note: "First layer looked fine",
      failureTags: [],
      successNotes: [],
      settings: {},
      parts: [{ partId: "hook", count: 1 }],
      createdBy: "u",
      createdAt: 1,
    },
  ],
  photos: [photo(photoId, attemptId)],
  queuedAt: 1,
});
const entryIds = () => outbox.getSnapshot().entries.map((entry) => entry.itemId);
const attemptPosts = () => calls.filter((call) => call.method === "POST" && call.path.endsWith("/attempts"));

const saved: Array<{ attempt: { id: string; itemId: string }; sentTo: string }> = [];
const dropped: string[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  calls.length = 0;
  stored.clear();
  saved.length = 0;
  dropped.length = 0;
  outbox.handlers = {
    attemptSaved: ((attempt: { id: string; itemId: string }, info?: { sentTo: string }) =>
      void saved.push({ attempt, sentTo: info?.sentTo ?? "" })) as never,
    photoDropped: ((message: string) => void dropped.push(message)) as never,
  };
  answer = () => ({ status: 200 });
});
afterEach(async () => {
  answer = () => ({ status: 200 });
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  for (const id of entryIds()) outbox.remove(id);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/**
 * The attempt's first send lands but is answered 500 (its answer lost); before the retry, the other phone moves it
 * to `to`, and the server answers the retry with it there. `meanwhile` runs between the two sends.
 */
function landedThenMoved(ids: ReturnType<typeof fresh>, meanwhile: () => void = () => undefined) {
  let posts = 0;
  answer = (call) => {
    if (call.method === "POST" && call.path === `/items/${ids.from}/attempts`) {
      posts += 1;
      if (posts === 1) {
        meanwhile();
        return { status: 500 };
      }
      return { status: 201, body: { attempt: { id: ids.attemptId, itemId: ids.to } } };
    }
    if (call.method === "PATCH") return { status: 200, body: { attempt: { id: ids.attemptId, itemId: ids.to } } };
    if (call.method === "PUT") return { status: 201, body: { photo: { id: ids.photoId, itemId: ids.to } } };
    return { status: 200 };
  };
}

describe("an attempt that landed, lost its answer and was moved before the retry", () => {
  // The fix itself is the server's (it answered this retry 409, which the outbox took for "gone"): the e2e
  // (answer-lost-7) and the worker test fail on main for it. This only guards that the outbox keeps going on its answer.
  it("keeps its photo and sends it after the attempt, which the server files where the attempt is now", async () => {
    const ids = fresh();
    landedThenMoved(ids);
    await outbox.add(logged(ids.from, ids.attemptId, ids.photoId));
    await vi.advanceTimersByTimeAsync(30_000);

    expect(attemptPosts()).toHaveLength(2);
    const put = calls.find((call) => call.method === "PUT");
    expect(put?.path).toBe(`/api/items/${ids.from}/photos/${ids.photoId}`);
    expect(put?.form?.attemptId).toBe(ids.attemptId);
    expect(saved.map((s) => s.attempt)).toEqual([{ id: ids.attemptId, itemId: ids.to }]);
    expect(dropped).toEqual([]);
    expect(entryIds()).toEqual([]);
  });

  it("doesn't delete the moved attempt when its build is deleted here during the retry, and an Undo sends the photo", async () => {
    const ids = fresh();
    let removed: unknown;
    landedThenMoved(ids);
    const moving = answer;
    let posts = 0;
    answer = (call) => {
      if (call.method === "POST" && call.path.endsWith("/attempts") && ++posts === 2) removed = outbox.remove(ids.from);
      return moving(call);
    };
    await outbox.add(logged(ids.from, ids.attemptId, ids.photoId));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(removed).toBeDefined();
    expect(calls.filter((call) => call.method === "DELETE" && call.path.startsWith("/attempts/"))).toEqual([]);
    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
    // In the build it was moved to, on this phone's screens too.
    expect(saved).toEqual([{ attempt: { id: ids.attemptId, itemId: ids.to }, sentTo: ids.from }]);

    outbox.restore(removed);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.filter((call) => call.method === "PUT").map((call) => call.form?.attemptId)).toEqual([ids.attemptId]);
    expect(entryIds()).toEqual([]);
  });

  it("doesn't delete the moved attempt when it is removed here during the retry", async () => {
    const ids = fresh();
    landedThenMoved(ids);
    const moving = answer;
    let posts = 0;
    answer = (call) => {
      if (call.method === "POST" && call.path.endsWith("/attempts") && ++posts === 2)
        outbox.removeAttempt(ids.attemptId);
      return moving(call);
    };
    await outbox.add(logged(ids.from, ids.attemptId, ids.photoId));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.filter((call) => call.method === "DELETE")).toEqual([]);
    expect(saved.map((s) => s.attempt.itemId)).toEqual([ids.to]);
    expect(entryIds()).toEqual([]);
  });

  it("still deletes an attempt removed here during its send when it stayed in this build", async () => {
    const ids = fresh();
    answer = (call) => {
      if (call.method === "POST" && call.path.endsWith("/attempts")) {
        outbox.removeAttempt(ids.attemptId);
        return { status: 201, body: { attempt: { id: ids.attemptId, itemId: ids.from } } };
      }
      return { status: 204 };
    };
    await outbox.add(logged(ids.from, ids.attemptId, ids.photoId));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.filter((call) => call.method === "DELETE").map((call) => call.path)).toEqual([
      `/attempts/${ids.attemptId}`,
    ]);
    expect(saved).toEqual([]);
  });

  it("sends the words typed meanwhile, but not the parts this build counted", async () => {
    const ids = fresh();
    landedThenMoved(ids, () =>
      outbox.updatePendingAttempt(ids.attemptId, {
        note: "First layer looked fine, then it curled",
        parts: [{ partId: "hook", count: 0 }],
      }),
    );
    await outbox.add(logged(ids.from, ids.attemptId, ids.photoId));
    await vi.advanceTimersByTimeAsync(30_000);

    const patches = calls.filter((call) => call.method === "PATCH");
    expect(patches.map((call) => [call.path, call.json])).toEqual([
      [`/attempts/${ids.attemptId}`, { note: "First layer looked fine, then it curled" }],
    ]);
    expect(entryIds()).toEqual([]);
  });

  it("still sends the parts when the attempt stayed where it was logged", async () => {
    const ids = fresh();
    let posts = 0;
    answer = (call) => {
      if (call.method === "POST" && call.path.endsWith("/attempts")) {
        posts += 1;
        if (posts === 1) {
          outbox.updatePendingAttempt(ids.attemptId, { parts: [{ partId: "hook", count: 0 }] });
          return { status: 500 };
        }
        return { status: 201, body: { attempt: { id: ids.attemptId, itemId: ids.from } } };
      }
      return { status: 201, body: { attempt: { id: ids.attemptId, itemId: ids.from }, photo: { id: ids.photoId } } };
    };
    await outbox.add(logged(ids.from, ids.attemptId, ids.photoId));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.filter((call) => call.method === "PATCH").map((call) => call.json)).toEqual([
      { parts: [{ partId: "hook", count: 0 }] },
    ]);
  });

  it("drops what was queued behind an attempt that is really gone (deleted: 409)", async () => {
    const ids = fresh();
    answer = (call) => (call.method === "POST" ? { status: 409 } : { status: 201 });
    await outbox.add(logged(ids.from, ids.attemptId, ids.photoId));
    await vi.advanceTimersByTimeAsync(150_000);
    expect(calls.filter((call) => call.method === "PUT")).toEqual([]);
    expect(saved).toEqual([]);
    expect(entryIds()).toEqual([]);
  });
});
