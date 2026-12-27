import type { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../../src/shared/api.ts";

/**
 * lib/older-answers.ts: an answer the server read before a change made here never undoes it, and that costs no reads:
 * on a slow line, with someone typing, there are as many as were asked for.
 */
type Lib = typeof import("../../src/client/lib/older-answers.ts");
let lib: Lib;
let client: QueryClient;
let stopWatching: Array<() => void> = [];

const IDEAS = ["items", "list", "ideas"];
const BUILDS = ["items", "list", "builds"];
const detail = (id: string) => ["items", "detail", id];
const idea = (id: string, fields: Partial<Item> = {}) =>
  ({
    id,
    stage: "idea",
    title: id,
    note: "",
    createdAt: 1,
    tags: [],
    photos: [],
    parts: [],
    attempts: [],
    ...fields,
  }) as unknown as Item;

/** The server, whose answers take `get` ms and hold what was there as they were asked for; and how it was asked. */
let db: Map<string, Item>;
let line: { get: number; reads: number; now: number; most: number };
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
async function read<T>(answer: () => T): Promise<T> {
  line.reads += 1;
  line.now += 1;
  line.most = Math.max(line.most, line.now);
  const given = structuredClone(answer());
  await sleep(line.get);
  line.now -= 1;
  return given;
}

/** Shows an idea and both lists, as an idea's page does. */
async function show(id: string) {
  const { QueryObserver } = await import("@tanstack/react-query");
  const all = (ideas: boolean) => () => [...db.values()].filter((item) => (item.stage === "idea") === ideas);
  const queries: Array<[string[], string | undefined, () => unknown]> = [
    [detail(id), id, () => db.get(id) ?? null],
    [IDEAS, undefined, all(true)],
    [BUILDS, undefined, all(false)],
  ];
  for (const [queryKey, item, answer] of queries) {
    client.setQueryData(queryKey, structuredClone(answer()));
    const observer = new QueryObserver(client, {
      queryKey,
      queryFn: () => lib.askAfterChanges(client, queryKey, item, () => read(answer)),
      staleTime: Number.POSITIVE_INFINITY,
    });
    stopWatching.push(observer.subscribe(() => undefined));
  }
}

/** A change made here: in the caches at once, on the server `ms` later (never, with none), its read there half way. */
async function change(id: string, make: (item: Item) => Item | null, ms?: number, path = `/items/${id}`) {
  patch(id, make);
  const over = lib.writeStarts(path, "{}");
  if (ms === undefined) return;
  await sleep(ms / 2);
  const item = db.get(id);
  const next = item && make(item);
  if (next) db.set(id, next);
  else db.delete(id);
  await sleep(ms / 2);
  over?.();
}
function patch(id: string, make: (item: Item) => Item | null) {
  const to = (item: Item) => {
    const next = make(item);
    lib.changedHere(id, item, next);
    return next;
  };
  for (const list of [IDEAS, BUILDS])
    client.setQueryData<Item[]>(list, (items) =>
      items?.flatMap((item) => (item.id === id ? (to(item) ?? []) : [item])),
    );
  client.setQueryData<Item | null>(detail(id), (item) => (item ? to(item) : item));
}
const shown = (id: string) => client.getQueryData<Item | null>(detail(id));
const listed = (id: string) => client.getQueryData<Item[]>(IDEAS)?.find((item) => item.id === id);
const refetch = () => {
  for (const { queryKey } of client.getQueryCache().getAll()) void client.invalidateQueries({ queryKey, exact: true });
};

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.resetModules();
  lib = await import("../../src/client/lib/older-answers.ts");
  const { QueryClient } = await import("@tanstack/react-query");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  db = new Map();
  line = { get: 300, reads: 0, now: 0, most: 0 };
});
afterEach(() => {
  for (const stop of stopWatching) stop();
  stopWatching = [];
  client.clear();
  vi.useRealTimers();
});

describe("typing on a slow line", () => {
  /** Two minutes of typing: a save every 2 s that takes 700 ms, answers of 1.5 s, and a feed that asks every 10 s. */
  async function type(change1: (n: number) => (item: Item) => Item, meanwhile: () => void = () => undefined) {
    line.get = 1500;
    const feed = setInterval(refetch, 10_000);
    for (let n = 0; n < 60; n++) {
      void change("a", change1(n), 700);
      if (n === 30) meanwhile();
      await vi.advanceTimersByTimeAsync(2000);
    }
    clearInterval(feed);
  }

  it("asks as often as the feed does, and no more at once than there are things on screen", async () => {
    db.set("a", idea("a"));
    await show("a");
    await type((n) => (item) => ({ ...item, note: `word ${n}` }));
    // Twelve rounds of the feed, three queries each.
    expect(line.reads).toBeLessThanOrEqual(36);
    expect(line.most).toBeLessThanOrEqual(3);
    // And once more when the typing stops, for each at most.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(line.reads).toBeLessThanOrEqual(39);
    expect(shown("a")?.note).toBe("word 59");
  });

  it("shows the other phone's news within one round of the feed, never the older words", async () => {
    db.set("a", idea("a", { attempts: [{ id: "t", note: "", outcome: null }] as unknown as Item["attempts"] }));
    db.set("b", idea("b"));
    await show("a");
    const notes: string[] = [];
    const write = (n: number) => (item: Item) => ({
      ...item,
      attempts: item.attempts.map((attempt) => ({ ...attempt, note: `word ${n}` })),
    });
    const seen: Record<string, number> = {};
    let at = 0;
    const stop = client.getQueryCache().subscribe(() => {
      notes.push(shown("a")?.attempts[0]?.note ?? "gone");
      if (!at) return;
      if (shown("a")?.forWhom === "Mila") seen.field ??= Date.now() - at;
      if (shown("a")?.attempts[0]?.outcome === "success") seen.attempt ??= Date.now() - at;
      if (listed("b")?.title === "Renamed") seen.list ??= Date.now() - at;
    });
    await type(write, () => {
      at = Date.now();
      const a = db.get("a") as Item;
      const attempts = a.attempts.map((attempt) => ({ ...attempt, outcome: "success" as const }));
      db.set("a", { ...a, forWhom: "Mila", attempts });
      db.set("b", { ...(db.get("b") as Item), title: "Renamed" });
    });
    stop();
    for (const news of ["field", "attempt", "list"]) expect(seen[news], news).toBeLessThanOrEqual(12_000);
    // The words only ever go forward.
    const order = notes.map((note) => Number(note.replace("word ", "")));
    expect(order).toEqual([...order].sort((a, b) => a - b));
  });
});

describe("a write that is never answered", () => {
  it("holds up no read, not even two in a row", async () => {
    db.set("a", idea("a"));
    await show("a");
    void change("a", (item) => item, undefined, "/photos/p");
    await vi.advanceTimersByTimeAsync(30_000);
    const took: number[] = [];
    for (let n = 0; n < 2; n++) {
      const from = Date.now();
      let done = 0;
      void lib
        .askAfterChanges(client, IDEAS, undefined, () => read(() => [...db.values()]))
        .then(() => {
          done = Date.now();
        });
      await vi.advanceTimersByTimeAsync(25_000);
      took.push(done - from);
    }
    expect(took).toEqual([300, 300]);
  });

  it("keeps its change on screen for ten seconds, then what the server says stands", async () => {
    db.set("a", idea("a"));
    await show("a");
    void change("a", (item) => ({ ...item, tags: ["Kitchen"] }));
    await vi.advanceTimersByTimeAsync(5000);
    refetch();
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown("a")?.tags).toEqual(["Kitchen"]);
    await vi.advanceTimersByTimeAsync(5000);
    refetch();
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown("a")?.tags).toEqual([]);
  });
});

describe("an answer older than a change made here", () => {
  /** Asks, makes the change while the answer is on its way, and lets the answer in. */
  async function overtaken(make: (item: Item) => Item | null, news: () => void = () => undefined) {
    news();
    refetch();
    await vi.advanceTimersByTimeAsync(100);
    void change("a", make, 100);
    await vi.advanceTimersByTimeAsync(300);
  }

  it("keeps the change, takes the rest, and is asked once more", async () => {
    db.set("a", idea("a", { tags: ["Kitchen"] }));
    await show("a");
    await overtaken(
      (item) => ({ ...item, tags: [] }),
      () => db.set("a", { ...(db.get("a") as Item), title: "Renamed" }),
    );
    expect(shown("a")).toMatchObject({ tags: [], title: "Renamed" });
    expect(listed("a")).toMatchObject({ tags: [], title: "Renamed" });
    const before = line.reads;
    // The other person's tag, put on at the same moment: hidden until then.
    db.set("a", { ...(db.get("a") as Item), tags: ["Gifts"] });
    await vi.advanceTimersByTimeAsync(20_000);
    expect(shown("a")?.tags).toEqual(["Gifts"]);
    expect(line.reads - before).toBeLessThanOrEqual(2);
  });

  it("keeps a change made and taken back while it was read", async () => {
    db.set("a", idea("a"));
    await show("a");
    void change("a", (item) => ({ ...item, upNext: 1 }), 100);
    await vi.advanceTimersByTimeAsync(60);
    refetch();
    void change("a", (item) => ({ ...item, upNext: null }), 100);
    await vi.advanceTimersByTimeAsync(400);
    expect(shown("a")?.upNext).toBeNull();
  });

  it("keeps things by their id: one taken off, one added, and the other phone's beside them", async () => {
    const part = (id: string, position: number, name = id) => ({ id, position, name });
    db.set("a", idea("a", { parts: [part("hull", 0), part("deck", 1)] as Item["parts"] }));
    await show("a");
    await overtaken(
      (item) => ({ ...item, parts: [...item.parts.slice(1), part("mast", 2)] as Item["parts"] }),
      () => {
        const a = db.get("a") as Item;
        db.set("a", { ...a, parts: [part("hull", 0), part("deck", 1, "Top deck"), part("bow", 3)] as Item["parts"] });
      },
    );
    expect(shown("a")?.parts.map((one) => one.name)).toEqual(["Top deck", "mast", "bow"]);
  });

  it("neither brings back an idea that went to the builds or was deleted, nor loses one that was made", async () => {
    for (const id of ["a", "b", "c"]) db.set(id, idea(id));
    await show("c");
    refetch();
    await vi.advanceTimersByTimeAsync(100);
    void change("a", (item) => ({ ...item, stage: "building" }), 100);
    void change("b", () => null, 100);
    const made = idea("d", { createdAt: 2 });
    client.setQueryData<Item[]>(IDEAS, (items) => [made, ...(items ?? [])]);
    lib.changedHere("d", null, made);
    await vi.advanceTimersByTimeAsync(300);
    expect(client.getQueryData<Item[]>(IDEAS)?.map((item) => item.id)).toEqual(["d", "c"]);
  });

  it("takes the answer as it is once the write was over before it was asked", async () => {
    db.set("a", idea("a"));
    await show("a");
    void change("a", (item) => ({ ...item, upNext: 1 }), 100);
    await vi.advanceTimersByTimeAsync(200);
    db.set("a", { ...(db.get("a") as Item), upNext: 4 });
    refetch();
    await vi.advanceTimersByTimeAsync(400);
    expect(shown("a")?.upNext).toBe(4);
  });
});

describe("writeStarts", () => {
  it("follows the writes that change an idea or build", () => {
    for (const path of [
      "/items/a",
      "/items/a/parts",
      "/items/up-next/order",
      "/attempts/x",
      "/photos/x/restore",
      "/files/f",
    ])
      expect(lib.writeStarts(path, "{}"), path).toBeTypeOf("function");
  });
  it("leaves out uploads, comments, a draft that keeps its request open, and everything else", () => {
    expect(lib.writeStarts("/items/a/files/f", new FormData())).toBeUndefined();
    for (const path of ["/items/a/comments", "/items/a/draft", "/spools/a", "/session"])
      expect(lib.writeStarts(path, "{}"), path).toBeUndefined();
  });
  it("counts a move, and a file's or attempt's write, for every item: their paths don't name the build", async () => {
    for (const path of ["/items/b/move", "/items/b/unmove", "/files/f", "/attempts/t"]) {
      db.set("a", idea("a"));
      await show("a");
      void change("a", (item) => ({ ...item, title: "Changed" }), 400, path);
      await vi.advanceTimersByTimeAsync(50);
      refetch();
      await vi.advanceTimersByTimeAsync(320);
      expect(shown("a")?.title, path).toBe("Changed");
      await vi.advanceTimersByTimeAsync(20_000);
    }
  });
});
