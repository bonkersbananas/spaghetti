import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

/**
 * Made-up runs of the outbox (decision 0112), the same ones every time: an idea, a build with something waiting, a
 * print, a photo or a slicer file is saved, deleted, undone and deleted again through the functions the screens call,
 * while answers are slow, lost or errors (also after the write has landed), the signal goes, the page is reloaded or
 * closed for three days, the device keeps nothing for a while, another build uploads, and the other person deletes things too. However a run went: the server
 * holds what the person last asked for, nothing typed is gone without a word, and a delete from hours ago is not
 * carried out. OUTBOX_RUNS=7000 tries more of them (OUTBOX_FIRST=7001 goes on); a failing run is named by its seed.
 */
const RUNS = Number(process.env.OUTBOX_RUNS) || 400;
const FIRST = Number(process.env.OUTBOX_FIRST) || 1;
const RELOADS = process.env.OUTBOX_RELOADS !== "0";
const HOUR = 60 * 60_000;

// --- chance, the same every time ---
let state = 0;
/** mulberry32 */
function chance() {
  state = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(state ^ (state >>> 15), 1 | state);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const upTo = (n: number) => Math.floor(chance() * n);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// --- the server: what it holds, and by whom it was deleted ---
type Row = { deletedBy?: "me" | "other"; note?: string };
type Body = { id?: string; note?: string };
type Answer = { status: number; replayed?: boolean };
const rows = new Map<string, Row>();
const answers = new Map<string, number>();
const broken: string[] = [];
let log: string[] = [];
/** When the last delete here was tapped, for something the server had confirmed. */
let confirmedDeleteAt: number | undefined;
/** Undos tapped, and restores done whose answer is remembered: one more would undo what the other person did since. */
let taps = 0;
let restored = 0;
const live = (path: string) => rows.has(path) && !rows.get(path)?.deletedBy;
function handle(method: string, full: string, json: Body = {}): number {
  const path = full.split("?")[0] as string;
  if (path.endsWith("/restore")) {
    const row = rows.get(path.replace("/restore", ""));
    if (!row) return 404;
    if (restored >= taps && row.deletedBy === "other")
      broken.push("an Undo done twice undid the other person's delete");
    row.deletedBy = undefined;
    return 200;
  }
  if (method === "DELETE") {
    const row = rows.get(path);
    if (!row || row.deletedBy) return 404;
    if (confirmedDeleteAt !== undefined && Date.now() - confirmedDeleteAt > HOUR + 60_000)
      broken.push("a delete from hours ago was carried out");
    row.deletedBy = "me";
    return 204;
  }
  const [, item] = /^\/items\/([^/]+)/.exec(path) ?? [];
  if (item && !live(`/items/${item}`)) return 404;
  if (method === "PATCH") {
    const row = rows.get(path);
    if (!row || !live(path) || !live("/items/home")) return 404;
    row.note = json.note ?? row.note;
  }
  if (method === "GET" || method === "PATCH") return 200;
  const made = path.endsWith("/file")
    ? path
    : method === "PUT"
      ? `/photos/${path.split("/").pop()}`
      : path.endsWith("/attempts")
        ? `/attempts/${json.id}`
        : `/items/${json.id}`;
  if (made.endsWith("/file") && !(live("/attempts/print") && live("/items/home"))) return 404;
  const row = rows.get(made);
  if (!row) rows.set(made, { note: json.note });
  // A photo or a file sent again comes back; an item or an attempt doesn't.
  else if (row.deletedBy && method === "PUT") row.deletedBy = undefined;
  else if (row.deletedBy) return 409;
  return 201;
}
/** What a read of the build or idea answers. */
const drawn = () => ({
  ...item,
  photos: live("/photos/photo") ? [photoRow] : [],
  attempts: live("/attempts/print")
    ? [{ ...print, itemId: "home", file: live("/attempts/print/file") ? fileRow : null }]
    : [],
});

// --- the way there and back ---
let healed = false;
/** No signal at all: nothing gets through, and the app knows. */
let signal = true;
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
  json?: Body,
): Promise<Answer | "lost"> {
  if (from !== page) return never;
  if (!signal) {
    await sleep(50);
    return from === page ? "lost" : never;
  }
  const big = path.includes("/items/busy/photos");
  const fate = healed || big || chance() < 0.6 ? undefined : fates[upTo(fates.length)];
  const slow = big ? 60_000 : healed ? 50 : chance() < 0.3 ? 4000 : 400;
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
    const status = known ?? handle(method, path, json);
    if (method !== "GET" && !big)
      log.push(`${method} ${path} ${status}${known ? " again" : ""}${fate ? ` (${fate})` : ""}`);
    // An error after the write landed isn't remembered (worker/idempotency.ts): sent again, it is done again.
    if (fate === "500 back") answer = { status: 500 };
    else {
      if (key !== undefined && method !== "GET") answers.set(key, status);
      if (path.includes("/restore") && known === undefined) restored += 1;
      if (!fate) answer = { status, replayed: known !== undefined };
    }
  }
  await sleep(upTo(slow));
  return from === page ? answer : never;
}

let online = true;
const listeners = new Set<() => void>();
function unreachable() {
  if (!online) return;
  online = false;
  const back = () => {
    if (!signal) return void setTimeout(back, 1000);
    online = true;
    for (const listener of listeners) listener();
  };
  setTimeout(back, 1000);
}
vi.mock("../../src/client/lib/connection.ts", () => ({
  isOnline: () => online,
  reportReachable: () => undefined,
  reportUnreachable: unreachable,
  isFlapping: () => false,
  subscribeConnection: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
}));
type Entry = { itemId: string; photos: unknown[]; queuedAt: number; [key: string]: unknown };
const stored = new Map<string, Entry>();
/** Whether the device keeps what is put on it. */
let room = true;
/** Whether the page says that it couldn't keep something. */
let unkept = false;
const idb = (mine: number) => {
  return {
    openStore: () => ({
      all: async () => [...stored.values()].map((entry) => structuredClone(entry)),
      put: async (entry: Entry) => {
        if (!room) throw new DOMException("full", "QuotaExceededError");
        if (mine === page) stored.set(entry.itemId, structuredClone(entry));
      },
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
    api: async (path: string, init: { method?: string; json?: Body; idempotencyKey?: string } = {}) => {
      const key = init.idempotencyKey ?? crypto.randomUUID();
      const send = () => request(mine, init.method ?? "GET", path, key, init.json);
      let answer = await send();
      // lib/api.ts asks once more, under the same key.
      if (answer === "lost" && online) {
        await sleep(500);
        answer = await send();
      }
      if (answer === "lost") {
        unreachable();
        throw new TypeError("Failed to fetch");
      }
      if (answer.status >= 400) throw new ApiError(answer.status);
      if (path.startsWith("/items?")) return { items: live("/items/home") ? [drawn()] : [] };
      if (path.startsWith("/items")) return { item: drawn(), attempt: { ...print, itemId: "home", file: null } };
      return { attempt: { ...print, itemId: "home", file: null } };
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
vi.mock("../../src/client/lib/read-only.ts", () => ({ canEdit: () => true, useReadOnly: () => false }));
vi.mock("../../src/client/lib/drafts.ts", () => ({ draftSavedCapture: () => undefined }));
const said: string[] = [];
let tap: (() => unknown) | undefined;
vi.mock("@/components/ui/Toast", () => ({
  toast: {
    undo: (_words: string, options: { onUndo: () => unknown }) => {
      tap = options.onUndo;
    },
    message: () => undefined,
    error: (words: string) => said.push(words),
    stay: () => {
      unkept = true;
    },
    dismiss: () => {
      unkept = false;
    },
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
      this.responseText = JSON.stringify({
        photo: { ...photoRow, id: this.path.split("/").pop(), itemId: this.path.split("/")[2] },
        attempt: { ...print, itemId: "home", file: fileRow },
      });
      this.onload?.();
    });
  }
}

// --- the page ---
type Outbox = {
  add(entry: Entry): Promise<void>;
  pickUp(): Promise<void>;
  retryNow(): void;
  pendingFile(attemptId: string): object | undefined;
  getSnapshot(): { entries: Entry[] };
  updatePending(id: string, changes: Body): boolean;
  updatePendingAttempt(id: string, changes: Body): boolean;
};
type Act = (client: QueryClient, ...rest: unknown[]) => void;
let outbox: Outbox;
let client: QueryClient;
let acts: { deleteItem: Act; deleteAttempt: Act; removePhoto: Act; removeSlicerFile: Act };
let ideas: { queryKey: string[]; queryFn: () => Promise<{ id: string }[]> };
const lib = "../../src/client/lib";
async function open(daysLater = 0) {
  for (const arrives of onTheWay) arrives(chance() < 0.5);
  onTheWay.clear();
  // What those do on the server.
  await vi.advanceTimersByTimeAsync(0);
  // Clearing the timers sets the clock back.
  const now = Date.now();
  vi.clearAllTimers();
  vi.setSystemTime(now + daysLater * 24 * HOUR);
  page += 1;
  if (daysLater) {
    // The server keeps an answer for two days.
    answers.clear();
    restored = 0;
  }
  tap = undefined;
  online = true;
  if (!signal) unreachable();
  listeners.clear();
  // Nothing holds on to the page before (thousands of runs would fill the memory).
  vi.stubGlobal("document", new EventTarget());
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("matchMedia", () => ({ matches: true }));
  vi.mocked(console.error).mockClear();
  vi.resetModules();
  // Each page has its own, so that what the last one still had on its way stays with it.
  const mine = page;
  vi.doMock("../../src/client/lib/idb.ts", () => idb(mine));
  vi.doMock("../../src/client/lib/api.ts", () => api(mine));
  ({ outbox } = (await import(`${lib}/outbox.ts`)) as { outbox: Outbox });
  const items = await import(`${lib}/items.ts`);
  const { deleteAttempt } = await import(`${lib}/builds.ts`);
  const { removeSlicerFile } = await import(`${lib}/slicer-files.ts`);
  acts = { deleteItem: items.deleteItem, removePhoto: items.removePhoto, deleteAttempt, removeSlicerFile };
  ideas = items.ideasQuery;
  // What the outbox loads as it needs it, here before: an import takes real time, which the runs' clock doesn't wait for.
  // (Not every version has the later ones.)
  for (const late of ["images", "drafts", "outbox-late", "idea-moved"])
    await import(`${lib}/${late}.ts`).catch(() => undefined);
  client = new QueryClient();
  client.setQueryData(["items", "detail", "home"], live("/items/home") ? drawn() : null);
  items.connectOutbox(client);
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
  parts: [],
  createdBy: "u",
  createdAt: 1,
};
const item = {
  id: "home",
  stage: "building",
  title: "Cable chain",
  note: "",
  coverPhotoId: null,
  createdAt: 1,
  parts: [],
};
const photoRow = { id: "photo", itemId: "home", attemptId: null, position: 0, createdAt: 1 };
const fileRow = { id: "file", name: "hull.3mf", size: 1 };
const pixels = { large: new Blob(["l"]), thumb: new Blob(["t"]), width: 1, height: 1, color: "#000000", takenAt: null };
const waiting = {
  photo: { photos: [{ id: "photo", file: pixels.large }] },
  print: { attempts: [print], photos: [] },
  file: {
    files: [{ ...fileRow, attemptId: "print", plate: 1, plateCount: 1, prefill: {}, queuedAt: 1 }],
    photos: [],
  },
};
const view = { ...print, number: 1, pending: false, file: null as unknown };
/** What is deleted, what was typed or photographed, what the server has at first, and how it is deleted. */
const scenes: Record<
  string,
  { path: string; typed: string[]; has: string[]; entry: object; remove: () => void; offline?: boolean }
> = {
  "an idea": {
    path: "/items/home",
    typed: ["/items/home"],
    has: [],
    entry: { create: { title: null, note: "Cable chain", createdAt: 1, createdBy: "u" }, photos: [] },
    remove: () => acts.deleteItem(client, { ...item, stage: "idea", photos: [], attempts: [] }),
  },
  "a build with a print waiting": {
    path: "/items/home",
    typed: ["/attempts/print"],
    has: ["/items/home"],
    entry: waiting.print,
    remove: () => acts.deleteItem(client, { ...item, photos: [], attempts: [] }),
  },
  "a build with a photo waiting": {
    path: "/items/home",
    typed: ["/photos/photo"],
    has: ["/items/home"],
    entry: waiting.photo,
    remove: () => acts.deleteItem(client, { ...item, photos: [], attempts: [] }),
  },
  "a print": {
    path: "/attempts/print",
    typed: ["/attempts/print"],
    has: ["/items/home"],
    entry: waiting.print,
    remove: () => acts.deleteAttempt(client, "home", view),
  },
  "a saved print with a photo waiting": {
    path: "/attempts/print",
    typed: ["/photos/photo"],
    has: ["/items/home", "/attempts/print"],
    entry: { photos: [{ id: "photo", attemptId: "print", file: pixels.large }] },
    remove: () => acts.deleteAttempt(client, "home", view),
  },
  "a photo": {
    path: "/photos/photo",
    typed: ["/photos/photo"],
    has: ["/items/home"],
    entry: waiting.photo,
    remove: () => acts.removePhoto(client, photoRow),
  },
  "a saved photo, with a print waiting": {
    path: "/photos/photo",
    typed: ["/attempts/print"],
    has: ["/items/home", "/photos/photo"],
    entry: waiting.print,
    remove: () => acts.removePhoto(client, photoRow),
  },
  "a slicer file": {
    path: "/attempts/print/file",
    typed: ["/attempts/print/file"],
    has: ["/items/home", "/attempts/print"],
    entry: waiting.file,
    remove: () =>
      // As the page shows it, which may not know yet that the file got there.
      acts.removeSlicerFile(client, "home", { ...view, file: { ...fileRow, pending: !!outbox.pendingFile("print") } }),
  },
};
const names = Object.keys(scenes);

async function run(seed: number): Promise<string[]> {
  state = seed;
  const name = names[seed % names.length] as string;
  const { path, typed, has, entry, remove } = scenes[name] as (typeof scenes)[string];
  for (const store of [rows, answers, stored]) store.clear();
  broken.length = 0;
  said.length = 0;
  log = [];
  healed = false;
  restored = 0;
  taps = 0;
  confirmedDeleteAt = undefined;
  onTheWay.clear();
  vi.setSystemTime(Date.UTC(2027, 0, 2));
  for (const row of has) rows.set(row, {});
  rows.set("/items/busy", {});
  // Saved without a signal, sometimes.
  signal = chance() > 0.2;
  room = chance() > 0.15;
  unkept = false;
  if (!room) log.push("the device keeps nothing");
  await open();

  let want: "here" | "gone" = "here";
  /** The other person deleted it, or the build it is in, with nothing asked here since. */
  let others = false;
  /** The other person brought back what was deleted here. */
  let broughtBack = false;
  let theirs: { what: string; at: number; want: string } | undefined;
  /** The last words typed into it while it waited, and how much had been said by then. */
  let words: { note: string; path: string; said: number } | undefined;
  /** What was said since the last delete. */
  let since = 0;
  const stayed = () =>
    said.slice(since).some((words) => words.startsWith("Couldn't delete") || words.includes("still here"));
  const saved = () => live(path);
  const queued = () => outbox.getSnapshot().entries.some((one) => one.itemId === "home");
  /** There is room again, and the app is looked at: what waits is on the device from here, and nothing says otherwise. */
  const recover = async () => {
    // What was put there just now has its answer.
    await vi.advanceTimersByTimeAsync(0);
    log.push("the device has room again");
    room = true;
    outbox.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    const words = (one?: Entry) => JSON.stringify(one);
    for (const one of outbox.getSnapshot().entries)
      if (words(stored.get(one.itemId)) !== words(one)) broken.push("still not on the device, which has room again");
    if (unkept) broken.push("said not to be on the device, which has it");
  };
  // Another build's photos, uploading for minutes.
  if (chance() < 0.3)
    await outbox.add({
      itemId: "busy",
      photos: Array.from({ length: 4 }, (_, i) => ({ id: `busy${i}`, processed: pixels })),
      queuedAt: 0,
    });
  await outbox.add({ itemId: "home", queuedAt: 1, ...structuredClone(entry) } as unknown as Entry);
  const steps = 2 + upTo(6);
  for (let i = 0; i < steps; i++) {
    const before = said.length;
    const nothing = log.length;
    await vi.advanceTimersByTimeAsync(chance() < 0.2 ? 9000 : upTo(1500));
    const late = said.slice(before).filter((one) => one.startsWith("Couldn't bring it back"));
    if (late.length > 1) broken.push("a late Undo was said twice");
    if (late.length && !signal && log.length === nothing) broken.push("a late Undo was said with no signal");
    if (want === "gone" && stayed()) want = "here";
    const dice = chance();
    if (!room && chance() < 0.3) await recover();
    else if (room && chance() < 0.05) {
      room = false;
      log.push("the device keeps nothing");
    }
    // Saved without a signal, or unsent for long, and not on the device: that is said (and the page isn't closed then).
    if (!room && !signal && !stored.has("home") && queued()) {
      await vi.advanceTimersByTimeAsync(10_000);
      if (queued() && !stored.has("home") && !unkept) broken.push("not on the device, without a word");
    }
    if (RELOADS && room && dice < 0.12) {
      log.push("reload");
      await open();
    } else if (RELOADS && room && dice < 0.16) {
      log.push("closed for three days");
      await open(3);
    } else if (dice < 0.22) {
      signal = !signal;
      if (!signal) unreachable();
      log.push(signal ? "the signal is back" : "the signal is gone");
      // Hours without one, sometimes.
      if (!signal && chance() < 0.4) {
        log.push("three hours");
        await vi.advanceTimersByTimeAsync(3 * HOUR);
      }
    } else if (dice < 0.32) {
      // The thing itself, or the build it is in.
      const what = chance() < 0.5 ? path : "/items/home";
      const row = rows.get(what);
      if (row && !row.deletedBy) {
        row.deletedBy = "other";
        others = true;
        // Nothing of it was asked here since: if they undo it within seconds, it is as if they never had.
        theirs = { what, at: Date.now(), want };
        log.push(`the other person deletes ${what}`);
      }
    } else if (dice < 0.38) {
      const what = theirs && rows.get(theirs.what)?.deletedBy === "other" ? theirs.what : path;
      const row = rows.get(what);
      if (row?.deletedBy) {
        row.deletedBy = undefined;
        broughtBack = true;
        if (want === "here" && theirs?.want === "here" && theirs.what === what && Date.now() - theirs.at < 100_000)
          others = [...rows.values()].some((one) => one.deletedBy === "other");
        log.push(`the other person brings ${what} back`);
      }
    } else if (want === "here" && dice < 0.6) {
      const note = `Typed at step ${i}`;
      const into = name === "an idea" ? "/items/home" : "/attempts/print";
      const waits =
        name === "an idea" ? outbox.updatePending("home", { note }) : outbox.updatePendingAttempt("print", { note });
      if (waits) {
        words = { note, path: into, said: said.length };
        log.push(`types "${note}"`);
      }
    } else if (want === "here") {
      // Saved and settled, its delete isn't the outbox's any more.
      if (!queued()) continue;
      tap = undefined;
      const entries = outbox.getSnapshot().entries.find((one) => one.itemId === "home");
      const own =
        entries?.create || (entry as { create?: object }).create
          ? true
          : typed.includes(path) &&
            JSON.stringify([entries?.attempts, entries?.photos, entries?.files]).includes(path.split("/")[2] ?? "");
      confirmedDeleteAt = own ? undefined : Date.now();
      log.push("delete");
      since = said.length;
      theirs = undefined;
      remove();
      want = "gone";
    } else if (tap) {
      log.push("undo");
      want = "here";
      confirmedDeleteAt = undefined;
      taps += 1;
      // Brought back whoever deleted it; the build around it stays as the other person left it.
      others = path !== "/items/home" && !live("/items/home") && rows.has("/items/home");
      void tap();
      tap = undefined;
    }
  }
  if (!room) await recover();
  log.push("all is well again");
  healed = true;
  signal = true;
  await vi.advanceTimersByTimeAsync(12 * 60_000);
  if (want === "gone" && stayed()) want = "here";
  if (want === "gone" && saved() && live("/items/home") && !broughtBack)
    broken.push("deleted here, and live on the server");
  // Words for something dropped before they brought it back don't excuse what is gone now.
  const word = said.some((words) => words.startsWith("Couldn't add that") || words === "Photo not saved");
  if (want === "here") {
    if (!others && !saved()) broken.push("asked for, and not on the server");
    for (const one of typed)
      if (!rows.has(one) && !(others && word)) broken.push(`typed, and gone${others ? " without a word" : ""}: ${one}`);
  }
  const typedOn = words && rows.get(words.path);
  if (
    want === "here" &&
    words &&
    typedOn?.note !== words.note &&
    !said.slice(words.said).some((one) => one.startsWith("Couldn't add"))
  )
    broken.push("words typed while it was sent are gone without a word");
  if (outbox.getSnapshot().entries.length) broken.push("still in the queue");
  if (unkept) broken.push("still said not to be on the device");
  const listed = client.fetchQuery({ ...ideas, staleTime: 0 });
  await vi.advanceTimersByTimeAsync(1000);
  if (((await listed).length === 1) !== live("/items/home")) broken.push("the list doesn't have what the server has");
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
  for (let seed = FIRST; seed < FIRST + RUNS; seed++) {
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
