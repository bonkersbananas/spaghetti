import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/outbox.ts: a capture or a print deleted while its first send was on its way is deleted on the server too. An
 * Undo after that sends it again, which the server answers with 409 "deleted": it must be brought back there, or the
 * idea (its words, its photos) is gone from both.
 */
const stored = new Map<string, unknown>();
type Call = { method: string; path: string; json?: Record<string, unknown> };
const calls: Call[] = [];
type Answer = { status: number; code?: string; body?: unknown };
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
      if (result.status >= 400) throw new ApiError(result.status, result.code ?? "boom", "boom");
      return result.body;
    },
  };
});

const outboxPath = "../../src/client/lib/outbox.ts";
type Entry = { itemId: string; photos: unknown[]; queuedAt: number; [key: string]: unknown };
const { outbox } = (await import(outboxPath)) as {
  outbox: {
    add(entry: Entry): Promise<void>;
    remove(itemId: string): Entry | undefined;
    restore(entry: Entry): void;
    removeAttempt(attemptId: string): unknown;
    restoreAttempt(removed: unknown): void;
    getSnapshot(): { entries: Entry[] };
    handlers: Record<string, (...args: never[]) => void>;
  };
};

/** A server that keeps one row per path: made by POST, deleted and restored as the Worker does. */
const rows = new Map<string, "live" | "deleted" | "gone">();
let during: (call: Call) => void = () => undefined;
const server = (call: Call): Answer => {
  const made = /\/attempts$/.test(call.path) ? "/attempts" : "/items";
  const id = call.method === "POST" && call.json?.id ? `${made}/${call.json.id}` : call.path.replace(/\/restore$/, "");
  const body = { item: { id: id.split("/")[2] }, attempt: { id: id.split("/")[2], itemId: "build" } };
  if (call.path.endsWith("/restore")) {
    if (rows.get(id) === "gone") return { status: 404 };
    rows.set(id, "live");
    return { status: 200, body };
  }
  if (call.method === "DELETE") {
    rows.set(id, "deleted");
    return { status: 204 };
  }
  if (rows.has(id) && rows.get(id) !== "live") return { status: 409, code: "deleted" };
  rows.set(id, "live");
  return { status: 201, body };
};

const capture = (itemId: string): Entry => ({
  itemId,
  create: { title: null, note: "Cable chain", createdAt: 1, createdBy: "u" },
  photos: [],
  queuedAt: 1,
});
const logged = (attemptId: string): Entry => ({
  itemId: "build",
  attempts: [
    {
      id: attemptId,
      outcome: null,
      printedAt: 1,
      note: "First layer looked fine",
      failureTags: [],
      successNotes: [],
      settings: {},
      createdBy: "u",
      createdAt: 1,
    },
  ],
  photos: [],
  queuedAt: 1,
});
const settled = () => vi.advanceTimersByTimeAsync(30_000);
const saved: string[] = [];
let n = 0;
let id = "";

beforeEach(() => {
  vi.useFakeTimers();
  calls.length = 0;
  saved.length = 0;
  rows.clear();
  during = () => undefined;
  id = `id${++n}`;
  answer = (call) => {
    const result = server(call);
    during(call);
    return result;
  };
  outbox.handlers = {
    itemSaved: ((item: { id: string }) => void saved.push(item.id)) as never,
    attemptSaved: ((attempt: { id: string }) => void saved.push(attempt.id)) as never,
  };
});
afterEach(() => void vi.useRealTimers());

describe("a capture deleted while its first send is on its way", () => {
  /** Deletes it as the server has it and the page doesn't know yet. */
  const deletedOnItsWay = async () => {
    let removed: Entry | undefined;
    during = (call) => {
      if (call.method === "POST" && !removed) removed = outbox.remove(id);
    };
    await outbox.add(capture(id));
    await settled();
    expect(rows.get(`/items/${id}`)).toBe("deleted");
    return removed as Entry;
  };

  it("comes back on the server with an Undo after it was deleted there", async () => {
    outbox.restore(await deletedOnItsWay());
    await settled();
    expect(rows.get(`/items/${id}`)).toBe("live");
    expect(saved).toEqual([id]);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("is tried again while the server can't bring it back, and let go once it is gone for good", async () => {
    const removed = await deletedOnItsWay();
    const well = answer;
    answer = (call) => (call.path.endsWith("/restore") ? { status: 500 } : well(call));
    outbox.restore(removed);
    await settled();
    expect(outbox.getSnapshot().entries).toHaveLength(1);
    rows.set(`/items/${id}`, "gone");
    answer = well;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("stays deleted when the other person deleted it after an Undo here of what had never been sent", async () => {
    const well = answer;
    answer = () => ({ status: 500 });
    await outbox.add(capture(id));
    outbox.restore(outbox.remove(id) as Entry);
    // A later try lands, its answer is lost, and the other person deletes the idea.
    await settled();
    rows.set(`/items/${id}`, "deleted");
    answer = well;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(rows.get(`/items/${id}`)).toBe("deleted");
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("comes back when it is deleted and undone once more after a reload, which forgets what was deleted there", async () => {
    rows.set(`/items/${id}`, "deleted");
    // As the last visit saved it: undone, and not restored on the server yet.
    await outbox.add({ ...capture(id), settle: [{ path: `/items/${id}`, back: true }] });
    outbox.restore(outbox.remove(id) as Entry);
    await settled();
    expect(rows.get(`/items/${id}`)).toBe("live");
  });

  it("stays deleted when the other person deleted it and nobody here undid that", async () => {
    rows.set(`/items/${id}`, "deleted");
    await outbox.add(capture(id));
    await settled();
    expect(rows.get(`/items/${id}`)).toBe("deleted");
    expect(outbox.getSnapshot().entries).toEqual([]);
  });
});

describe("one rule: what may have reached the server gets its delete or its Undo, in order", () => {
  const lostFirst = () => {
    let lost = false;
    const well = answer;
    answer = (call) => {
      const result = well(call);
      if (call.method === "POST" && !call.path.endsWith("/restore") && !lost) {
        lost = true;
        return { status: 500 };
      }
      return result;
    };
  };

  it("deletes an idea there when its save landed but the answer was lost", async () => {
    lostFirst();
    await outbox.add(capture(id));
    await vi.advanceTimersByTimeAsync(10);
    expect(rows.get(`/items/${id}`)).toBe("live");
    outbox.remove(id);
    await settled();
    expect(rows.get(`/items/${id}`)).toBe("deleted");
    expect(outbox.getSnapshot().entries).toEqual([]);
  });

  it("deletes a print there when its save landed but the answer was lost", async () => {
    lostFirst();
    await outbox.add(logged(id));
    await vi.advanceTimersByTimeAsync(10);
    outbox.removeAttempt(id);
    await settled();
    expect(rows.get(`/attempts/${id}`)).toBe("deleted");
  });

  it("stays deleted when it is deleted again while its Undo's answer is lost", async () => {
    let removed: Entry | undefined;
    let again = false;
    const well = answer;
    answer = (call) => {
      const result = well(call);
      if (call.path.endsWith("/restore") && !again) {
        again = true;
        outbox.remove(id);
        return { status: 500 };
      }
      return result;
    };
    during = (call) => {
      if (call.method === "POST" && !removed) removed = outbox.remove(id);
    };
    await outbox.add(capture(id));
    await settled();
    outbox.restore(removed as Entry);
    await settled();
    expect(again).toBe(true);
    expect(rows.get(`/items/${id}`)).toBe("deleted");
  });
});

describe("a print deleted while its first send is on its way", () => {
  it.each(["after it was deleted there", "while that delete is on its way"])(
    "comes back with an Undo %s",
    async (when) => {
      let removed: unknown;
      during = (call) => {
        if (call.method === "POST" && !removed) removed = outbox.removeAttempt(id);
        if (call.method === "DELETE" && when.startsWith("while")) outbox.restoreAttempt(removed);
      };
      await outbox.add(logged(id));
      await settled();
      if (when.startsWith("after")) outbox.restoreAttempt(removed);
      await settled();
      expect(rows.get(`/attempts/${id}`)).toBe("live");
      expect(saved).toEqual([id]);
      expect(outbox.getSnapshot().entries).toEqual([]);
    },
  );
});
