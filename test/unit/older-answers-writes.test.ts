import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Attempt, DeletedItem, Item, Photo } from "../../src/shared/api.ts";
import { REPLAYED_HEADER } from "../../src/shared/idempotency.ts";

/**
 * The app's own writes with lib/older-answers.ts, on a line where every answer takes 0.4 s: a read asked on purpose
 * right after a write is taken as it comes, not five seconds later, and what a write brought back or moved shows.
 */
vi.mock("@/components/ui/Toast", () => ({
  toast: { error: vi.fn(), undo: vi.fn(), message: vi.fn(), dismiss: vi.fn(), action: vi.fn() },
}));

// By paths the type check doesn't follow: the modules use the app's aliases.
const lib = async (name: string) => (await import(`../../src/client/lib/${name}.ts`)) as Record<string, never>;
// biome-ignore lint/suspicious/noExplicitAny: the modules' own types aren't checked here.
type Any = any;
let items: Any;
let client: QueryClient;
let stops: Array<() => void> = [];

/** The server: what it has, and what it does with a write (its answer, and how long that takes on its way back). */
let db: Map<string, Item>;
let serve: (
  method: string,
  path: string,
  body: Any,
) => { json?: object; status?: number; replayed?: true; after?: number };

const IDEAS = ["items", "list", "ideas"];
const BUILDS = ["items", "list", "builds"];
const detail = (id: string) => ["items", "detail", id];
const shown = (id: string) => client.getQueryData<Item | null>(detail(id));
const listed = (key: string[]) => client.getQueryData<Item[]>(key)?.map((item) => item.id);
const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const idea = (id: string, fields: object = {}) =>
  ({
    id,
    stage: "idea",
    title: id,
    note: "",
    createdAt: 1,
    updatedAt: 1,
    upNext: null,
    tags: [],
    photos: [],
    parts: [],
    attempts: [],
    files: [],
    draft: null,
    ...fields,
  }) as unknown as Item;
const change = (id: string, fields: object) => db.set(id, { ...(db.get(id) as Item), ...fields });

beforeEach(async () => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  vi.resetModules();
  db = new Map();
  serve = () => ({ json: {} });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal("window", { addEventListener() {}, scrollTo() {} });
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = url.replace("/api", "");
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    await sleep(200);
    const all = [...db.values()];
    const id = path.match(/^\/items\/([^/?]+)$/)?.[1];
    const { json, status, replayed, after } =
      init.method && init.method !== "GET"
        ? serve(init.method, path, typeof init.body === "string" ? JSON.parse(init.body) : undefined)
        : id
          ? { json: { item: db.get(id) } }
          : { json: { items: all.filter((item) => (item.stage === "idea") === path.includes("stage=idea")) } };
    const body = JSON.stringify(json ?? { error: { code: "invalid", message: "No." } });
    await sleep(after ?? 200);
    return new Response(body, { status: status ?? 200, headers: replayed ? { [REPLAYED_HEADER]: "true" } : {} });
  });
  items = await lib("items");
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false, networkMode: "always" } } });
});
afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  client.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Shows a list or an item, already here unless it is still `loading`. */
function show(query: Any, { loading = false } = {}) {
  if (!loading) {
    const [, kind, id] = query.queryKey as string[];
    const all = [...db.values()].filter((item) => (item.stage === "idea") === (id === "ideas"));
    client.setQueryData(query.queryKey, structuredClone(kind === "detail" ? db.get(id as string) : all));
  }
  stops.push(new QueryObserver(client, query).subscribe(() => undefined));
}

it("shows the title Claude's draft gave with the draft, not five seconds later", async () => {
  db.set("a", idea("a", { title: null, note: "https://makerworld.com/en/models/1" }));
  show(items.itemQuery("a"));
  const draft = { status: "drafted", applied: ["title"], site: "makerworld" };
  serve = () => {
    change("a", { title: "A hook", draft });
    return { json: { draft } };
  };
  const drafts: Any = await lib("drafts");
  void drafts.requestDraft(client, db.get("a"));
  await wait(410);
  expect(shown("a")?.draft?.status).toBe("drafted");
  await wait(410);
  expect(shown("a")?.title).toBe("A hook");
});

it("says Claude is reading an attempt's photo as soon as it is saved", async () => {
  const attempt = { id: "t", itemId: "a", printedAt: 1, createdAt: 1, photoRead: null } as unknown as Attempt;
  db.set("a", idea("a", { stage: "building", attempts: [attempt] }));
  show(items.itemQuery("a"));
  const { outbox }: Any = await lib("outbox");
  outbox.resume = async () => undefined;
  items.connectOutbox(client);
  const photo = { id: "p", itemId: "a", attemptId: "t", position: 0, createdAt: 1 } as unknown as Photo;
  change("a", { photos: [photo], attempts: [{ ...attempt, photoRead: { photoId: "p", status: "reading" } }] });
  outbox.handlers.photoSaved(photo);
  await wait(410);
  expect(shown("a")?.attempts[0]?.photoRead?.status).toBe("reading");
});

it("takes the other phone's newer words when a save is answered from the server's memory", async () => {
  db.set("a", idea("a"));
  show(items.itemQuery("a"));
  // The words had landed before, and were added to since.
  change("a", { note: "Mine, and theirs" });
  serve = () => ({ json: { item: idea("a", { note: "Mine" }) }, replayed: true });
  void items.saveItemChanges(client, "a", { note: "Mine" });
  await wait(410);
  expect(shown("a")?.note).toBe("Mine");
  await wait(410);
  expect(shown("a")?.note).toBe("Mine, and theirs");
});

it("puts a photo order that was refused right at once", async () => {
  const photos = ["p", "q"].map((id, position) => ({ id, itemId: "a", position, createdAt: 1 }));
  db.set("a", idea("a", { photos }));
  show(items.itemQuery("a"));
  serve = () => ({ status: 500 });
  const { reorderPhotos }: Any = await lib("item-photos");
  void reorderPhotos(client, "a", ["q", "p"]);
  await wait(100);
  expect(shown("a")?.photos.map(({ id }) => id)).toEqual(["q", "p"]);
  await wait(720);
  expect(shown("a")?.photos.map(({ id }) => id)).toEqual(["p", "q"]);
});

it("shows a build started while the builds were still loading, on its page and in the list", async () => {
  db.set("a", idea("a"));
  show(items.ideasQuery);
  show(items.buildsQuery, { loading: true });
  await wait(100);
  serve = (_method, _path, { stage }) => ({ json: { item: change("a", { stage }).get("a") }, after: 2000 });
  const builds: Any = await lib("builds");
  builds.startBuild(client, { ...db.get("a"), pending: false });
  show(items.itemQuery("a"), { loading: true });
  const gone: number[] = [];
  for (let ms = 0; ms < 3000; ms += 50) {
    await wait(50);
    if (shown("a") === null) gone.push(ms);
  }
  expect(gone).toEqual([]);
  expect(shown("a")?.stage).toBe("building");
  expect(listed(BUILDS)).toEqual(["a"]);
  expect(listed(IDEAS)).toEqual([]);
});

it("shows an idea restored from Deleted though its delete has no answer yet", async () => {
  db.set("a", idea("a"));
  db.set("b", idea("b"));
  show(items.ideasQuery);
  const kept = db.get("a") as Item;
  serve = (method) => {
    if (method === "DELETE") {
      db.delete("a");
      return { json: {}, after: 60_000 };
    }
    return { json: { item: db.set("a", kept).get("a") } };
  };
  items.deleteItem(client, { ...kept, pending: false });
  await wait(10_000);
  expect(listed(IDEAS)).toEqual(["b"]);
  const deleted: Any = await lib("deleted");
  void deleted.restoreDeletedItem(client, { id: "a", stage: "idea", title: "a", deletedAt: 1 } as DeletedItem, vi.fn());
  await wait(410);
  expect(listed(IDEAS)?.sort()).toEqual(["a", "b"]);
  await wait(5000);
  expect(listed(IDEAS)?.sort()).toEqual(["a", "b"]);
});

it("keeps words that are sent again after a save that failed, on the page and in the list", async () => {
  const attempt = { id: "t", itemId: "a", printedAt: 1, createdAt: 1, note: "", settings: {} } as unknown as Attempt;
  db.set("a", idea("a", { stage: "building", note: "Old", attempts: [attempt] }));
  show(items.itemQuery("a"));
  show(items.buildsQuery);
  const { saveAttemptChanges }: Any = await lib("attempt-saves");
  const save = () => [
    items.saveItemChanges(client, "a", { note: "New" }).catch(() => undefined),
    saveAttemptChanges(client, "a", "t", { note: "New" }).catch(() => undefined),
  ];
  serve = () => ({ status: 503 });
  save();
  await wait(5000);
  // Sent again, on a line so slow that an answer asked meanwhile is in before the words are.
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
    await new Promise((resolve) => setTimeout(resolve, init.method === "PATCH" ? 3000 : 200));
    const item = db.get("a");
    return Response.json(
      init.method === "PATCH" ? { item, attempt } : _url.includes("?") ? { items: [item] } : { item },
    );
  });
  save();
  await wait(100);
  void client.invalidateQueries();
  await wait(1000);
  const list = client.getQueryData<Item[]>(BUILDS);
  for (const copy of [shown("a"), list?.[0]]) {
    expect(copy?.note).toBe("New");
    expect(copy?.attempts[0]?.note).toBe("New");
  }
});

it("lets the other phone take off a photo that was saved while a note's save has no answer", async () => {
  db.set("a", idea("a"));
  show(items.itemQuery("a"));
  show(items.ideasQuery);
  const { outbox }: Any = await lib("outbox");
  outbox.resume = async () => undefined;
  items.connectOutbox(client);
  serve = () => ({ json: {}, after: 120_000 });
  void items.saveItemChanges(client, "a", { note: "Mine" });
  await wait(1000);
  const photo = { id: "p", itemId: "a", attemptId: null, position: 0, createdAt: 1 } as unknown as Photo;
  outbox.handlers.photoSaved(photo);
  await wait(1000);
  expect(shown("a")?.photos).toHaveLength(1);
  // The server has neither: the note isn't saved yet, and the photo was taken off again.
  void client.invalidateQueries();
  await wait(1000);
  for (const copy of [shown("a"), client.getQueryData<Item[]>(IDEAS)?.[0]])
    expect(copy).toMatchObject({ note: "Mine", photos: [] });
});
