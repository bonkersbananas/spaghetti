import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/**
 * Made-up runs of the outbox: an idea, a build with a print waiting, a print, a photo or a slicer
 * file is saved, deleted, undone and
 * deleted again in any order, while requests are slow, lost on the way there or back, or answered 500, 401 or 429, the
 * page is reloaded and the other person deletes it too. Then the connection heals. Whatever happened, the server must
 * hold what was asked for last, nothing typed may be gone, an Undo may not bring back the other person's delete, and an
 * Undo that takes long is said once. OUTBOX_RUNS=20000 tries more of them; a failing run is named by its seed.
 */
const RUNS = Number(process.env.OUTBOX_RUNS) || 400;
const RELOADS = process.env.OUTBOX_RELOADS !== "0";

// --- chance, the same every time ---
let state = 0;
const chance = () => {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const upTo = (ms: number) => Math.floor(chance() * ms);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// --- the server: rows by path, and the answers it remembers by key (src/worker/idempotency.ts) ---
type Row = { deletedBy?: "me" | "other" };
type Answer = { status: number; replayed?: boolean };
const rows = new Map<string, Row>();
const answers = new Map<string, number>();
const broken: string[] = [];
let log: string[] = [];
function handle(method: string, path: string, id?: string): number {
  const bring = (row: Row) => {
    if (row.deletedBy === "other") broken.push("brought back what the other person deleted");
    row.deletedBy = undefined;
  };
  if (path.endsWith("/restore")) {
    const row = rows.get(path.replace("/restore", ""));
    if (!row) return 404;
    bring(row);
    return 200;
  }
  if (method === "DELETE") {
    const row = rows.get(path);
    if (!row || row.deletedBy) return 404;
    row.deletedBy = "me";
    return 204;
  }
  if (method === "PATCH") return rows.has(path) ? 200 : 404;
  const [, item] = /^\/items\/([^/]+)/.exec(path) ?? [];
  if (item && (!rows.has(`/items/${item}`) || rows.get(`/items/${item}`)?.deletedBy)) return 404;
  const made = path.endsWith("/file")
    ? path
    : method === "PUT"
      ? `/photos/${path.split("/").pop()}`
      : path.endsWith("/attempts")
        ? `/attempts/${id}`
        : `/items/${id}`;
  const row = rows.get(made);
  if (!row) rows.set(made, {});
  // A photo sent again comes back; an item or an attempt doesn't.
  else if (row.deletedBy && method === "PUT") bring(row);
  else if (row.deletedBy) return 409;
  return 201;
}

// --- the way there and back ---
let healed = false;
/** Raised by a reload: nothing the page before it does reaches anything any more. */
let page = 0;
const never = new Promise<never>(() => undefined);
/**
 * Requests that haven't reached the server. A reload settles each: it got there first, or never does. (One that got there
 * after what the next page sends could undo that, and nothing on the page can know.)
 */
const onTheWay = new Set<(there: boolean) => void>();
const fates = ["lost there", "lost back", 500, "500 back", 401, 429] as const;
async function request(
  from: number,
  method: string,
  path: string,
  key: string | undefined,
  id?: string,
): Promise<Answer | "lost"> {
  if (from !== page) return never;
  const fate = healed || chance() < 0.6 ? undefined : fates[upTo(fates.length)];
  const slow = healed ? 50 : chance() < 0.3 ? 4000 : 400;
  const arrived = await new Promise<boolean>((arrives) => {
    onTheWay.add(arrives);
    setTimeout(() => {
      onTheWay.delete(arrives);
      arrives(true);
    }, upTo(slow));
  });
  if (!arrived) return never;
  let answer: Answer | "lost" = "lost";
  if (typeof fate === "number") answer = { status: fate };
  else if (fate !== "lost there") {
    const known = key === undefined ? undefined : answers.get(key);
    const status = known ?? handle(method, path, id);
    log.push(`${method} ${path} ${status}${known ? " again" : ""}${fate ? ` (${fate})` : ""}`);
    if (key !== undefined) answers.set(key, status);
    if (!fate) answer = { status, replayed: known !== undefined };
    if (fate === "500 back") answer = { status: 500 };
  }
  await sleep(upTo(slow));
  return from === page ? answer : never;
}

let online = true;
const listeners = new Set<() => void>();
function unreachable() {
  if (!online) return;
  online = false;
  setTimeout(() => {
    online = true;
    for (const listener of listeners) listener();
  }, 1000);
}
vi.mock("../../src/client/lib/connection.ts", () => ({
  isOnline: () => online,
  reportReachable: () => undefined,
  reportUnreachable: unreachable,
  isFlapping: () => false,
  subscribeConnection: (listener: () => void) => listeners.add(listener),
}));
type Entry = { itemId: string; photos: unknown[]; queuedAt: number; [key: string]: unknown };
const stored = new Map<string, Entry>();
const idb = (mine: number) => {
  return {
    openStore: () => ({
      all: async () => [...stored.values()].map((entry) => structuredClone(entry)),
      put: async (entry: Entry) => void (mine === page && stored.set(entry.itemId, structuredClone(entry))),
      delete: async (key: string) => void (mine === page && stored.delete(key)),
    }),
  };
};
const api = (mine: number) => {
  class ApiError extends Error {
    status: number;
    code = "deleted";
    constructor(status: number) {
      super(String(status));
      this.status = status;
    }
  }
  return {
    ApiError,
    notifyReplay: () => undefined,
    wasAnswered: (error: unknown) => error instanceof ApiError && error.status < 500,
    api: async (path: string, init: { method?: string; json?: { id?: string }; idempotencyKey?: string } = {}) => {
      const key = init.idempotencyKey ?? crypto.randomUUID();
      const send = () => request(mine, init.method ?? "GET", path, key, init.json?.id);
      let answer = await send();
      // lib/api.ts asks once more, under the same key.
      if (answer === "lost") {
        await sleep(500);
        answer = await send();
      }
      if (answer === "lost") {
        unreachable();
        throw new TypeError("Failed to fetch");
      }
      if (answer.status >= 400) throw new ApiError(answer.status);
      const id = init.json?.id ?? path.split("/")[2];
      return { item: { id, title: null, photos: [], attempts: [] }, attempt: { id, itemId: "home" } };
    },
  };
};
// Resizing takes its time too.
vi.mock("../../src/client/lib/images.ts", () => ({
  processPhoto: async () => {
    await sleep(upTo(3000));
    return pixels;
  },
  UnreadablePhotoError: class extends Error {},
}));
vi.mock("../../src/client/lib/previews.ts", () => ({ setPreview: () => undefined }));
vi.mock("../../src/client/lib/read-only.ts", () => ({ canEdit: () => true }));
vi.mock("../../src/client/lib/recent.ts", () => ({ forgetItem: () => undefined }));
const said: string[] = [];
let tap: (() => unknown) | undefined;
vi.mock("@/components/ui/Toast", () => ({
  toast: {
    undo: (_words: string, options: { onUndo: () => unknown }) => {
      tap = options.onUndo;
    },
    error: (words: string) => said.push(words),
  },
}));
vi.mock("@/lib/couldnt", () => ({ couldnt: (_error: unknown, words: string) => said.push(words) }));
class FakeXhr {
  status = 0;
  responseText = "";
  upload = {};
  onload?: () => void;
  onerror?: () => void;
  private path = "";
  private key?: string;
  private replayed = false;
  private mine = page;
  open(_method: string, url: string) {
    this.path = url.replace("/api", "");
  }
  setRequestHeader(name: string, value: string) {
    if (name.toLowerCase() === "idempotency-key") this.key = value;
  }
  getResponseHeader() {
    return String(this.replayed);
  }
  send() {
    void request(this.mine, "PUT", this.path, this.key).then((answer) => {
      if (answer === "lost") {
        unreachable();
        return this.onerror?.();
      }
      this.status = answer.status;
      this.replayed = !!answer.replayed;
      this.responseText = JSON.stringify({ photo: { id: this.path.split("/").pop() }, attempt: { id: "print" } });
      this.onload?.();
    });
  }
}

// --- the page ---
type Outbox = {
  add(entry: Entry): Promise<void>;
  pickUp(): Promise<void>;
  remove(itemId: string): unknown;
  removeAttempt(id: string): unknown;
  restoreAttempt(removed: unknown): void;
  removeFile(attemptId: string): { itemId: string; file: unknown } | undefined;
  restoreFile(itemId: string, file: unknown): void;
  removePhoto(id: string): { itemId: string; photo: unknown } | undefined;
  restorePhoto(itemId: string, photo: unknown): void;
  getSnapshot(): { entries: Entry[] };
  handlers: Record<string, (...args: never[]) => void>;
};
let outbox: Outbox;
let deleteItem: (client: QueryClient, item: unknown) => void;
const paths = { outbox: "../../src/client/lib/outbox.ts", items: "../../src/client/lib/items.ts" };
async function open() {
  for (const arrives of onTheWay) arrives(chance() < 0.5);
  onTheWay.clear();
  // What those do on the server.
  await vi.advanceTimersByTimeAsync(0);
  vi.clearAllTimers();
  page += 1;
  tap = undefined;
  online = true;
  listeners.clear();
  vi.resetModules();
  // Each page has its own, so that what the last one still had on its way stays with it.
  const mine = page;
  vi.doMock("../../src/client/lib/idb.ts", () => idb(mine));
  vi.doMock("../../src/client/lib/api.ts", () => api(mine));
  ({ outbox } = (await import(paths.outbox)) as { outbox: Outbox });
  ({ deleteItem } = (await import(paths.items)) as { deleteItem: typeof deleteItem });
  // What the outbox loads as it needs it, here before: an import takes real time, which the runs' clock doesn't wait for.
  for (const late of ["images", "outbox-late"]) await import(`../../src/client/lib/${late}.ts`);
  outbox.handlers = { writeRefused: (() => said.push("refused")) as never };
  await outbox.pickUp();
}

const print = {
  id: "print",
  outcome: "failed",
  printedAt: 1,
  note: "Let go at layer 40",
  failureTags: [],
  successNotes: [],
  settings: {},
};
const pixels = { large: new Blob(["l"]), thumb: new Blob(["t"]), width: 1, height: 1, color: "#000000", takenAt: null };
const scenes = {
  idea: {
    path: "/items/home",
    typed: ["/items/home"],
    entry: { create: { title: null, note: "Cable chain", createdAt: 1, createdBy: "u" }, photos: [] },
    stage: "idea",
  },
  "a build with a print waiting": {
    path: "/items/home",
    typed: ["/items/home", "/attempts/print"],
    entry: { attempts: [print], photos: [] },
    stage: "building",
  },
  "a build with a photo waiting": {
    path: "/items/home",
    typed: ["/items/home", "/photos/photo"],
    entry: { photos: [{ id: "photo", file: pixels.large }] },
    stage: "building",
  },
  print: { path: "/attempts/print", typed: ["/attempts/print"], entry: { attempts: [print], photos: [] } },
  photo: { path: "/photos/photo", typed: ["/photos/photo"], entry: { photos: [{ id: "photo", file: pixels.large }] } },
  "a slicer file": {
    path: "/attempts/print/file",
    typed: ["/attempts/print/file"],
    entry: {
      files: [
        {
          id: "file",
          attemptId: "print",
          name: "hull.3mf",
          size: 1,
          plate: 1,
          plateCount: 1,
          prefill: {},
          queuedAt: 1,
        },
      ],
      photos: [],
    },
  },
};
type Scene = keyof typeof scenes;
const names = Object.keys(scenes) as Scene[];

async function run(seed: number): Promise<string[]> {
  state = seed;
  const name = names[seed % names.length] as Scene;
  const { path, typed, entry, ...rest } = scenes[name];
  for (const store of [rows, answers, stored]) store.clear();
  broken.length = 0;
  said.length = 0;
  log = [];
  healed = false;
  onTheWay.clear();
  if (name !== "idea") rows.set("/items/home", {});
  await open();

  let want: "here" | "gone" = "here";
  let others = false;
  /** An Undo that hadn't got there 8 s on, with nothing else done meanwhile, must have been said, once. */
  let undo: { words: number; at: number; was: Row | undefined } | undefined;
  const item = { id: "home", title: "Cable chain", note: "", photos: [], attempts: [], createdAt: 1, pending: false };
  const remove = () => {
    // Saved and settled, its delete isn't the outbox's any more.
    if (!outbox.getSnapshot().entries.some((one) => one.itemId === "home")) return false;
    tap = undefined;
    if ("stage" in rest) deleteItem(new QueryClient(), { ...item, stage: rest.stage });
    else if (name === "print") {
      const removed = outbox.removeAttempt("print");
      if (!removed) return false;
      tap = () => outbox.restoreAttempt(removed);
    } else if (name === "a slicer file") {
      const removed = outbox.removeFile("print");
      if (!removed) return false;
      tap = () => outbox.restoreFile(removed.itemId, removed.file);
    } else {
      const removed = outbox.removePhoto("photo");
      if (!removed) return false;
      tap = () => outbox.restorePhoto(removed.itemId, removed.photo);
    }
    return true;
  };

  await outbox.add({ itemId: "home", queuedAt: 1, ...structuredClone(entry) });
  const steps = 2 + upTo(6);
  for (let i = 0; i < steps; i++) {
    const pause = chance() < 0.2 ? 9000 : upTo(1500);
    await vi.advanceTimersByTimeAsync(pause);
    if (
      said.includes(`Couldn't delete that ${rest && "stage" in rest && rest.stage === "idea" ? "idea" : "build"}`) &&
      want === "gone"
    )
      want = "here";
    if (undo && pause >= 8000 && "stage" in rest) {
      const late =
        rows.get(path)?.deletedBy === "me" &&
        undo.was?.deletedBy === "me" &&
        !log.slice(undo.at).some((line) => line.includes("restore 200"));
      const words = said.slice(undo.words).filter((one) => one !== "refused").length;
      if (late ? words !== 1 : words > 1) broken.push(`an Undo still not through was said ${words} times`);
    }
    undo = undefined;
    const dice = chance();
    if (RELOADS && dice < 0.15) {
      log.push("reload");
      await open();
    } else if (dice < 0.25) {
      const row = rows.get(path);
      // Not a file: sent again it comes back whoever deleted it, which is the server's rule for files.
      if (row && !row.deletedBy && name !== "a slicer file") {
        row.deletedBy = "other";
        others = true;
        log.push("the other person deletes it");
      }
    } else if (want === "here") {
      if (remove()) {
        want = "gone";
        log.push("delete");
      }
    } else if (tap) {
      undo = { words: said.length, at: log.length, was: rows.get(path) };
      log.push("undo");
      want = "here";
      void tap();
      tap = undefined;
    }
  }
  // Kept or brought back with its build, and then taken out by itself.
  const taken =
    name === "a build with a photo waiting" && want === "here" && chance() < 0.5 && !!outbox.removePhoto("photo");
  if (taken) log.push("remove the photo");
  healed = true;
  await vi.advanceTimersByTimeAsync(5 * 60_000);
  if (said.some((words) => words.startsWith("Couldn't delete")) && want === "gone") want = "here";

  const left = (one: string) => rows.get(one);
  if (want === "gone" && left(path) && !left(path)?.deletedBy) broken.push("deleted here, and live on the server");
  if (want === "here" && !others) {
    if (left(path)?.deletedBy) broken.push("asked for, and deleted on the server");
    for (const one of typed)
      if (!left(one) && !(taken && one === "/photos/photo")) broken.push(`typed, and gone: ${one}`);
  }
  if (taken && left("/photos/photo") && !left("/photos/photo")?.deletedBy)
    broken.push("a photo removed, and live on the server");
  // With the other person's delete it may be deleted, but what was typed is still in Deleted.
  if (want === "here" && others && !left(path)) broken.push(`typed, and gone: ${path}`);
  if (outbox.getSnapshot().entries.length) broken.push("still in the queue");
  return [...new Set(broken)];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("XMLHttpRequest", FakeXhr);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it(`${RUNS} made-up runs end as they were asked to`, { timeout: 20_000 + RUNS * 60 }, async () => {
  const failed: string[] = [];
  const kinds = new Map<string, number>();
  for (let seed = 1; seed <= RUNS; seed++) {
    const faults = await run(seed);
    if (!faults.length) continue;
    for (const fault of faults) {
      const kind = `${names[seed % names.length]}: ${fault.replace(/\d+ times/, "n times")}`;
      kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    }
    failed.push(`seed ${seed} (${names[seed % names.length]}): ${faults.join("; ")}\n    ${log.join("\n    ")}`);
  }
  if (process.env.OUTBOX_COUNT)
    console.log(
      `${failed.length} of ${RUNS} runs fail`,
      [...kinds].sort((a, b) => b[1] - a[1]),
    );
  expect(failed.length, failed.slice(0, 2).join("\n")).toBe(0);
});
