import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/outbox.ts: an entry that keeps failing on its own account is parked, so the captures queued behind it still
 * go; offline, a sign-out or the platform being down hold up the head as before.
 */
const online = { value: true };
const flapping = { value: false };
const listeners = new Set<() => void>();
const stored = new Map<string, unknown>();
type Call = { method: string; path: string; id?: string };
const calls: Call[] = [];
/** Answers by path: a status, or "network" for a request that never got an answer. */
let answer: (call: Call) => number | "network" | Promise<number | "network"> = () => 200;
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
  isFlapping: () => flapping.value,
  subscribeConnection: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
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
    api: async (path: string, init: { method?: string; json?: unknown } = {}) => {
      const call = { method: init.method ?? "GET", path, id: (init as { json?: { id?: string } }).json?.id };
      calls.push(call);
      const result = await answer(call);
      if (result === "network") {
        online.value = false;
        throw new TypeError("Failed to fetch");
      }
      if (result >= 400) throw new ApiError(result, "boom", "boom");
      if (path.endsWith("/attempts")) return { attempt: { id: "a" } };
      return { item: { id: path.split("/")[2] ?? call.id ?? "x", title: null } };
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
    void Promise.resolve(answer(call)).then((result) => {
      if (result === "network") return this.onerror?.();
      this.status = result;
      this.responseText = result < 300 ? JSON.stringify({ photo: { id: this.url.split("/").pop() } }) : "{}";
      this.onload?.();
    });
  }
}

// Imported by a computed path: the outbox reaches the app's components, which this project's tsconfig can't resolve.
// Loaded as it is needed: here before, as an import takes real time, which the tests' clock doesn't wait for.
const latePath = "../../src/client/lib/outbox-late.ts";
await import(latePath);
const outboxPath = "../../src/client/lib/outbox.ts";
type Entry = { itemId: string; photos: unknown[]; queuedAt: number; [key: string]: unknown };
const { outbox } = (await import(outboxPath)) as {
  outbox: {
    add(entry: Entry): Promise<void>;
    remove(itemId: string): unknown;
    restore(removed: unknown): void;
    removePhoto(photoId: string): unknown;
    retryNow(): void;
    resume(): Promise<void>;
    getSnapshot(): { entries: Entry[]; retrying: boolean };
    handlers: Record<string, (...args: never[]) => void>;
  };
};

let n = 0;
/** Ids no other test has used: the outbox is one module-wide queue, and a removed id stays cancelled. */
const fresh = <N extends string[]>(...names: N) => {
  n += 1;
  return names.map((name) => `${name}${n}`) as { [K in keyof N]: string };
};
const photo = (id: string) => ({
  id,
  processed: { large: new Blob(["l"]), thumb: new Blob(["t"]), width: 1, height: 1, color: "#000000", takenAt: null },
});
const capture = (itemId: string, queuedAt: number, extra: Partial<Entry> = {}): Entry => ({
  itemId,
  create: { title: null, note: "", createdAt: queuedAt, createdBy: "u" },
  photos: [photo(`${itemId}-p`)],
  queuedAt,
  ...extra,
});
const paths = () => calls.map((call) => `${call.method} ${call.path}`);
const photoPuts = (id: string) => calls.filter((c) => c.method === "PUT" && c.path.includes(`/items/${id}/photos/`));
const entryIds = () => outbox.getSnapshot().entries.map((entry) => entry.itemId);
const photoOf = (id: string) => (call: Call) => call.path.includes(`/items/${id}/photos/`);

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  online.value = true;
  flapping.value = false;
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
  it("sends the next capture while the first one's photo is refused every time, and tries the first again", async () => {
    const [a, b] = fresh("a", "b");
    answer = (call) => (photoOf(a)(call) ? 500 : 200);
    await outbox.add(capture(a, 1));
    await outbox.add(capture(b, 2));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(photoPuts(b)).toHaveLength(1);
    expect(entryIds()).toEqual([a]);
    const before = photoPuts(a).length;
    await vi.advanceTimersByTimeAsync(130_000);
    expect(photoPuts(a).length).toBeGreaterThan(before);
    expect(stored.get(a)).toBeTruthy();
    expect(outbox.getSnapshot().retrying).toBe(true);
  });

  it("sends the parked entry once the server takes it, after the one behind it, with its key, and nothing doubles", async () => {
    const [a, b] = fresh("a", "b");
    let broken = true;
    answer = (call) => (broken && photoOf(a)(call) ? 500 : 200);
    await outbox.add(capture(a, 1));
    await outbox.add(capture(b, 2));
    await vi.advanceTimersByTimeAsync(10_000);
    broken = false;
    await vi.advanceTimersByTimeAsync(70_000);
    expect(entryIds()).toEqual([]);
    const order = paths().filter((p) => p.startsWith("PUT"));
    // b's photo went in while a's was refused, and a's went in last.
    expect(order.at(-1)).toBe(`PUT /api/items/${a}/photos/${a}-p`);
    expect(order.indexOf(`PUT /api/items/${b}/photos/${b}-p`)).toBeLessThan(order.lastIndexOf(order.at(-1) ?? ""));
    // One key for every try of a's photo.
    const keysOf = (id: string) =>
      calls.flatMap((call, i) =>
        photoOf(id)(call) ? [xhrKeys[calls.slice(0, i).filter((c) => c.method === "PUT").length]] : [],
      );
    expect(new Set(keysOf(a)).size).toBe(1);
    expect(keysOf(a)[0]).toBeTruthy();
    expect(keysOf(a).length).toBeGreaterThanOrEqual(4);
    // Each item was created once, and b's photo went once.
    expect(
      calls
        .filter((c) => c.method === "POST" && c.path === "/items")
        .map((c) => c.id)
        .sort(),
    ).toEqual([a, b].sort());
    expect(photoPuts(b)).toHaveLength(1);
    expect(outbox.getSnapshot().retrying).toBe(false);
  });

  it("keeps an entry's own order: its attempt first, then its photo, though the next entry went", async () => {
    const [a, b] = fresh("a", "b");
    answer = (call) => (call.path === `/items/${a}/attempts` ? 500 : 200);
    await outbox.add({
      ...capture(a, 1),
      photos: [{ ...photo(`${a}-p`), attemptId: "att" }],
      attempts: [
        {
          id: "att",
          outcome: null,
          printedAt: 1,
          note: "",
          failureTags: [],
          successNotes: [],
          settings: {},
          createdBy: "u",
          createdAt: 1,
        },
      ],
    });
    await outbox.add(capture(b, 2));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(photoPuts(a)).toHaveLength(0);
    expect(photoPuts(b)).toHaveLength(1);
    expect(entryIds()).toEqual([a]);
  });

  it("does not skip ahead while the connection is down, and goes in order when it is back", async () => {
    const [a, b] = fresh("a", "b");
    answer = () => "network";
    await outbox.add(capture(a, 1));
    await outbox.add(capture(b, 2));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls.every((call) => call.id !== b && !call.path.includes(b))).toBe(true);
    expect(entryIds()).toEqual([a, b]);
    answer = () => 200;
    online.value = true;
    await vi.advanceTimersByTimeAsync(70_000);
    expect(entryIds()).toEqual([]);
    const created = calls.filter((c) => c.method === "POST" && c.path === "/items" && c.id).map((c) => c.id);
    expect(created.indexOf(a)).toBeLessThan(created.indexOf(b));
  });

  it.each([401, 403, 503])("does not skip ahead on a %i", async (status) => {
    const [a, b] = fresh("a", "b");
    answer = () => status;
    await outbox.add(capture(a, 1));
    await outbox.add(capture(b, 2));
    await vi.advanceTimersByTimeAsync(60_000);
    expect(calls.some((call) => call.id === b || call.path.includes(b))).toBe(false);
    expect(calls.length).toBeGreaterThan(3);
  });

  it("parks on a client exception too (not a network failure), and the next entry goes", async () => {
    const [a, b] = fresh("a", "b");
    const bad = capture(a, 1);
    Object.defineProperty(bad.create, "title", {
      get() {
        throw new Error("cannot read");
      },
      enumerable: true,
    });
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await outbox.add(bad);
    await outbox.add(capture(b, 2));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(photoPuts(b)).toHaveLength(1);
    expect(entryIds()).toEqual([a]);
    quiet.mockRestore();
  });

  it("backs off as a queue when every entry gets a 500: about one request a step, not one per entry", async () => {
    const ids = Array.from({ length: 6 }, (_, i) => fresh(`q${i}`)[0] as string);
    answer = () => 500;
    let at = 1;
    for (const id of ids) await outbox.add(capture(id, at++));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    const puts = calls.length;
    // A few tries to see it is not one entry, then one request per backoff step (up to a minute apart).
    expect(puts).toBeLessThanOrEqual(16);
    // The server takes them again: all go, each once.
    answer = () => 200;
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(entryIds()).toEqual([]);
  });

  it("a visit (retryNow) makes one parked entry due, not all of them", async () => {
    const ids = Array.from({ length: 4 }, (_, i) => fresh(`v${i}`)[0] as string);
    answer = () => 500;
    let at = 1;
    for (const id of ids) await outbox.add(capture(id, at++));
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    const before = calls.length;
    outbox.retryNow();
    await vi.advanceTimersByTimeAsync(50);
    expect(calls.length - before).toBeLessThanOrEqual(2);
  });

  it("keeps saying it is retrying while an entry stays parked, and a retry still tries it", async () => {
    const [a, b] = fresh("a", "b");
    answer = (call) => (photoOf(a)(call) ? 500 : 200);
    await outbox.add(capture(a, 1));
    await outbox.add(capture(b, 2));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(entryIds()).toEqual([a]);
    expect(outbox.getSnapshot().retrying).toBe(true);
    const before = photoPuts(a).length;
    outbox.retryNow();
    await vi.advanceTimersByTimeAsync(50);
    expect(photoPuts(a).length).toBe(before + 1);
  });

  it("takes nothing held against an entry when the step that kept failing is removed from it", async () => {
    const [a] = fresh("a");
    answer = (call) => (call.path.endsWith(`/photos/${a}-bad`) ? 500 : 200);
    await outbox.add(capture(a, 1, { photos: [photo(`${a}-bad`), photo(`${a}-good`)] }));
    await vi.advanceTimersByTimeAsync(7_000);
    expect(photoPuts(a).length).toBeGreaterThanOrEqual(3);
    expect(photoPuts(a).some((c) => c.path.endsWith("-good"))).toBe(false);
    outbox.removePhoto(`${a}-bad`);
    await vi.advanceTimersByTimeAsync(100);
    // The photo behind it goes at once, not when the entry's parking runs out.
    expect(photoPuts(a).some((c) => c.path.endsWith("-good"))).toBe(true);
  });

  it("an entry removed while its request failed isn't parked when it comes back (Undo)", async () => {
    const [a] = fresh("a");
    let held: ((status: number) => void) | undefined;
    let tries = 0;
    answer = (call) => {
      if (!photoOf(a)(call)) return 200;
      tries += 1;
      if (tries < 3) return 500;
      if (tries === 3) return new Promise<number>((resolve) => (held = resolve));
      return 200;
    };
    await outbox.add(capture(a, 1));
    await vi.advanceTimersByTimeAsync(7_000);
    expect(tries).toBe(3);
    const removed = outbox.remove(a);
    held?.(500);
    await vi.advanceTimersByTimeAsync(0);
    if (removed) outbox.restore(removed);
    await vi.advanceTimersByTimeAsync(100);
    expect(tries).toBe(4);
  });

  it.each([[false], [true]])(
    "a reconnect after a short spell online (flapping: %s) keeps or restarts the backoff",
    async (isFlapping) => {
      const [a] = fresh("a");
      answer = () => "network";
      // resume() hooks the connection (and the document, which this test environment lacks).
      vi.stubGlobal("document", { addEventListener: () => undefined, visibilityState: "hidden" });
      await outbox.resume();
      await outbox.add(capture(a, 1));
      // Tries at 0, 2, 6 s: the next wait is 8 s.
      await vi.advanceTimersByTimeAsync(7_000);
      const before = calls.length;
      flapping.value = isFlapping;
      online.value = true;
      for (const listener of listeners) listener();
      await vi.advanceTimersByTimeAsync(50);
      expect(calls.length).toBe(before + 1);
      // It failed again: the wait after it is 2 s if the backoff started over, longer if it went on.
      online.value = true;
      await vi.advanceTimersByTimeAsync(2_500);
      expect(calls.length).toBe(isFlapping ? before + 1 : before + 2);
    },
  );
});

describe("a refused capture", () => {
  it("is never dropped on a 400 or 404: it waits with its photo, is said once, and goes once the server takes it", async () => {
    const told: string[] = [];
    outbox.handlers = { writeRefused: ((_error: unknown, what: string) => told.push(what)) as never };
    const [a, b] = fresh("a", "b");
    let refusal = 400;
    answer = (call) => (call.method === "POST" && call.id === a ? refusal : 200);
    await outbox.add(capture(a, 1));
    await outbox.add(capture(b, 2));
    await vi.advanceTimersByTimeAsync(30_000);
    // The one behind it went; it stays, with its photo, in the queue and on the device.
    expect(entryIds()).toEqual([a]);
    expect(photoPuts(b)).toHaveLength(1);
    expect((stored.get(a) as Entry).photos).toHaveLength(1);
    refusal = 404;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(entryIds()).toEqual([a]);
    expect(told).toEqual(["capture"]);
    refusal = 201;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(entryIds()).toEqual([]);
    expect(photoPuts(a)).toHaveLength(1);
    outbox.handlers = {};
  });

  it("is dropped, with its photo, when the server says it was deleted (409)", async () => {
    const told: string[] = [];
    outbox.handlers = { writeRefused: ((_error: unknown, what: string) => told.push(what)) as never };
    const [a] = fresh("a");
    answer = (call) => (call.method === "POST" && call.id === a ? 409 : 200);
    await outbox.add(capture(a, 1));
    await vi.advanceTimersByTimeAsync(150_000);
    expect(entryIds()).toEqual([]);
    expect(photoPuts(a)).toHaveLength(0);
    expect(told).toEqual([]);
    outbox.handlers = {};
  });
});

describe("a refused print", () => {
  const pendingAttempt = (id: string) => ({
    id,
    outcome: null,
    printedAt: 1,
    note: "",
    failureTags: [],
    successNotes: [],
    settings: {},
    createdBy: "u",
    createdAt: 1,
  });

  it("holds only itself and what goes with it: the build's other prints and photos go, and it goes once taken", async () => {
    const told: string[] = [];
    outbox.handlers = { writeRefused: ((_error: unknown, what: string) => told.push(what)) as never };
    const [build, bad, good] = fresh("build", "bad", "good");
    let refused = true;
    answer = (call) => (refused && call.method === "POST" && call.id === bad ? 400 : 200);
    await outbox.add({
      itemId: build,
      attempts: [pendingAttempt(bad), pendingAttempt(good)],
      photos: [
        { ...photo(`${bad}-p`), attemptId: bad },
        { ...photo(`${good}-p`), attemptId: good },
        photo(`${build}-p`),
      ],
      queuedAt: 1,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    const sent = paths();
    expect(sent).toContain(`POST /items/${build}/attempts`);
    expect(calls.filter((c) => c.id === good)).toHaveLength(1);
    expect(sent).toContain(`PUT /api/items/${build}/photos/${good}-p`);
    expect(sent).toContain(`PUT /api/items/${build}/photos/${build}-p`);
    // The refused print's photo waits for it, kept with it.
    expect(sent).not.toContain(`PUT /api/items/${build}/photos/${bad}-p`);
    expect(entryIds()).toEqual([build]);
    expect(told).toEqual(["print"]);
    refused = false;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(entryIds()).toEqual([]);
    expect(paths()).toContain(`PUT /api/items/${build}/photos/${bad}-p`);
    outbox.handlers = {};
  });

  it("a refused finish doesn't hold up the photos queued behind it", async () => {
    outbox.handlers = { writeRefused: (() => undefined) as never };
    const [build, att] = fresh("build", "att");
    answer = (call) => (call.path === `/attempts/${att}/finish` ? 400 : 200);
    await outbox.add({
      itemId: build,
      finishes: [{ attemptId: att, outcome: "success", note: "", failureTags: [], successNotes: [] }],
      photos: [{ ...photo(`${att}-p`), attemptId: att }],
      queuedAt: 1,
    });
    await vi.advanceTimersByTimeAsync(10_000);
    expect(photoPuts(build)).toHaveLength(1);
    expect(entryIds()).toEqual([build]);
    answer = () => 200;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(entryIds()).toEqual([]);
    outbox.handlers = {};
  });
});

describe("a new capture's backoff", () => {
  it("starts again at 2 s while another entry has been failing for minutes", async () => {
    const [a, b] = fresh("a", "b");
    answer = (call) => (call.id === a ? 500 : 200);
    await outbox.add(capture(a, 1));
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    let blip = true;
    answer = (call) => {
      if (call.id === a) return 500;
      if (call.id === b && blip) {
        blip = false;
        return 503;
      }
      return 200;
    };
    await outbox.add(capture(b, 2));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(photoPuts(b)).toHaveLength(1);
  });
});
