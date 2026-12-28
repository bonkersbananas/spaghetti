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
    lib.changedHere(id, next, item);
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

  it("shows the other phone's news meanwhile, of this idea too", async () => {
    db.set("a", idea("a"));
    db.set("b", idea("b"));
    await show("a");
    const notes: string[] = [];
    let at = 0;
    let seen = 0;
    const stop = client.getQueryCache().subscribe(() => {
      notes.push(shown("a")?.note ?? "gone");
      if (at && !seen && listed("b")?.title === "Renamed" && shown("a")?.forWhom === "Mila") seen = Date.now() - at;
    });
    await type(
      (n) => (item) => ({ ...item, note: `word ${n}` }),
      () => {
        at = Date.now();
        db.set("a", { ...(db.get("a") as Item), forWhom: "Mila" });
        db.set("b", { ...(db.get("b") as Item), title: "Renamed" });
      },
    );
    expect(seen).toBeGreaterThan(0);
    expect(seen).toBeLessThanOrEqual(12_000);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(shown("a")).toMatchObject({ note: "word 59", forWhom: "Mila" });
    stop();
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

  it("keeps the words it was to save on screen however long it takes, and hides no other news", async () => {
    db.set("a", idea("a", { note: "old words" }));
    db.set("b", idea("b"));
    await show("a");
    void change("a", (item) => ({ ...item, note: "new words" }), 40_000);
    // Saved meanwhile, and over long before that one: its news isn't held up by it.
    void change("b", (item) => ({ ...item, upNext: 1 }), 200, "/photos/p");
    for (let n = 0; n < 4; n++) {
      await vi.advanceTimersByTimeAsync(4500);
      for (const id of ["a", "b"]) db.set(id, { ...(db.get(id) as Item), title: `Renamed ${n}` });
      refetch();
      await vi.advanceTimersByTimeAsync(500);
      expect(shown("a")?.note).toBe("new words");
      expect(listed("a")?.note).toBe("new words");
      expect(listed("b")?.title).toBe(`Renamed ${n}`);
      expect(shown("a")?.title).toBe(`Renamed ${n}`);
    }
    await vi.advanceTimersByTimeAsync(60_000);
    expect(shown("a")?.note).toBe("new words");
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

  it("keeps the field that was changed, takes all the rest, and is asked once more", async () => {
    db.set("a", idea("a", { tags: ["Kitchen"] }));
    db.set("b", idea("b"));
    await show("a");
    await overtaken(
      (item) => ({ ...item, tags: [] }),
      () => {
        db.set("a", { ...(db.get("a") as Item), title: "Renamed" });
        db.set("b", { ...(db.get("b") as Item), title: "Renamed too" });
      },
    );
    expect(shown("a")).toMatchObject({ tags: [], title: "Renamed" });
    expect(listed("a")).toMatchObject({ tags: [], title: "Renamed" });
    expect(listed("b")?.title).toBe("Renamed too");
    const before = line.reads;
    await vi.advanceTimersByTimeAsync(6000);
    expect(shown("a")).toMatchObject({ tags: [], title: "Renamed" });
    await vi.advanceTimersByTimeAsync(60_000);
    // The idea and the two lists, once each.
    expect(line.reads - before).toBeLessThanOrEqual(3);
  });

  it("keeps the change over a newer answer, whichever copies are here", async () => {
    db.set("a", idea("a"));
    await show("a");
    // The page closed; the list went on, and has the other phone's name for it.
    client.setQueryData<Item[]>(IDEAS, (items) => items?.map((item) => ({ ...item, title: "Renamed" })));
    db.set("a", { ...(db.get("a") as Item), title: "Renamed" });
    void client.invalidateQueries({ queryKey: IDEAS, exact: true });
    await vi.advanceTimersByTimeAsync(100);
    void change("a", (item) => ({ ...item, upNext: 1 }), 100);
    await vi.advanceTimersByTimeAsync(250);
    expect(listed("a")).toMatchObject({ title: "Renamed", upNext: 1 });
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

  it("neither brings back an idea that went to the builds or was deleted, nor loses one that was made", async () => {
    for (const id of ["a", "b", "c"]) db.set(id, idea(id));
    await show("c");
    refetch();
    await vi.advanceTimersByTimeAsync(100);
    void change("a", (item) => ({ ...item, stage: "building" }), 100);
    void change("b", () => null, 100);
    const made = idea("d", { createdAt: 2 });
    client.setQueryData<Item[]>(IDEAS, (items) => [made, ...(items ?? [])]);
    lib.changedHere("d", made);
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

describe("the rows of a list", () => {
  const rows = (...ids: string[]) => ids.map((id, position) => ({ id, note: "", settings: { nozzle: 0.4 }, position }));
  const build = (fields: object) => idea("a", { stage: "building", ...fields } as Partial<Item>);
  const write = (item: Item, list: "attempts" | "parts", id: string, note = "Mine") => ({
    ...item,
    [list]: item[list].map((row) => (row.id === id ? { ...row, note } : row)),
  });
  /** The other phone's change is read by the server, and this one's is made while that answer is on its way. */
  async function both(before: object, theirs: object, mine: (item: Item) => Item) {
    db.set("a", build(before));
    await show("a");
    db.set("a", build(theirs));
    refetch();
    await vi.advanceTimersByTimeAsync(100);
    void change("a", mine, 5000, "/attempts/x");
    await vi.advanceTimersByTimeAsync(300);
    return shown("a") as unknown as Record<string, Array<Record<string, unknown>>>;
  }

  it("keeps the words of one attempt and takes the other phone's in another, and in the same one's other fields", async () => {
    const [one, two] = rows("one", "two");
    const theirs = [
      { ...one, settings: { nozzle: 0.6 } },
      { ...two, note: "Theirs" },
    ];
    const here = await both({ attempts: [one, two] }, { attempts: theirs }, (item) => write(item, "attempts", "one"));
    expect(here.attempts).toEqual([
      { ...one, note: "Mine", settings: { nozzle: 0.6 } },
      { ...two, note: "Theirs" },
    ]);
  });

  it("keeps a photo that was added, one that was removed and the new order, with the other phone's among them", async () => {
    const [p, q, s] = rows("p", "q", "s");
    const theirs = { id: "theirs", position: 3 };
    const added = { id: "mine", position: 4 };
    const here = await both({ photos: [p, q, s] }, { photos: [p, q, s, theirs] }, (item) => ({
      ...item,
      photos: [{ ...s, position: 0 }, { ...p, position: 1 }, added] as unknown as Item["photos"],
    }));
    expect(here.photos?.map(({ id }) => id)).toEqual(["s", "p", "theirs", "mine"]);
  });

  it("keeps the new name of a row that is still being added, once that is saved", async () => {
    const [part] = rows("part");
    db.set("a", build({ parts: [] }));
    await show("a");
    patch("a", (item) => ({ ...item, parts: [part] as unknown as Item["parts"] }));
    lib.writeStarts("/items/a/parts", "{}");
    await vi.advanceTimersByTimeAsync(100);
    void change("a", (item) => write(item, "parts", "part", "New name"), 200);
    await vi.advanceTimersByTimeAsync(300);
    // The server is still at work on both: its answer has neither.
    refetch();
    await vi.advanceTimersByTimeAsync(400);
    expect(shown("a")?.parts).toMatchObject([{ note: "New name" }]);
  });

  it("keeps the words of an attempt that the page's older copy doesn't have yet", async () => {
    const [one] = rows("one");
    db.set("a", build({ attempts: [one] }));
    await show("a");
    client.setQueryData<Item>(detail("a"), (item) => ({ ...(item as Item), attempts: [] }));
    void change("a", (item) => ({ ...write(item, "attempts", "one"), upNext: 1 }), 5000, "/attempts/one");
    refetch();
    await vi.advanceTimersByTimeAsync(400);
    expect(shown("a")?.attempts).toMatchObject([{ note: "Mine" }]);
  });

  it("leaves out a row the other phone removed, though it was changed here", async () => {
    const [one, two] = rows("one", "two");
    const here = await both({ parts: [one, two] }, { parts: [two] }, (item) => write(item, "parts", "one"));
    expect(here.parts?.map(({ id }) => id)).toEqual(["two"]);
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
  it("brings the changes that waited for another write too, and lets go of one whose own write is over", async () => {
    db.set("a", idea("a"));
    await show("a");
    const tag = (item: Item) => ({ ...item, tags: [...(item.tags ?? []), "New"] });
    patch("a", (item) => ({ ...tag(item), note: "Mine", upNext: 1 }));
    const first = lib.writeStarts("/items/a", "{}");
    await vi.advanceTimersByTimeAsync(10);
    patch("a", tag);
    await vi.advanceTimersByTimeAsync(10);
    // Another item's write goes out meanwhile: it isn't the one the tag waits for.
    const other = lib.writeStarts("/photos/x", undefined);
    await vi.advanceTimersByTimeAsync(10);
    first?.();
    const second = lib.writeStarts("/items/a/tags/New", undefined);
    await vi.advanceTimersByTimeAsync(10);
    other?.();
    await vi.advanceTimersByTimeAsync(10);
    db.set("a", { ...(db.get("a") as Item), note: "Theirs", upNext: null });
    refetch();
    await vi.advanceTimersByTimeAsync(400);
    expect(shown("a")).toMatchObject({ note: "Theirs", upNext: null, tags: ["New", "New"] });
    second?.();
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
