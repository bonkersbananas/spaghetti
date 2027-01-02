import { afterEach, beforeEach, expect, it, vi } from "vitest";

/** lib/idb.ts on a stand-in of IndexedDB whose connections can die, as iOS ends them in the background. */
type Work = { error: unknown; oncomplete?: () => void; onerror?: () => void; onabort?: () => void };
class Connection {
  onclose?: () => void;
  onversionchange?: () => void;
  objectStoreNames = { contains: () => true };
  /** Why everything on it fails: from the start of a transaction, or while it is under way. */
  dead?: { start?: DOMException; later?: DOMException };
  /** Only the next thing on it fails. */
  once?: DOMException;
  close = vi.fn();
  transaction() {
    if (this.dead?.start) throw this.dead.start;
    const work: Work = { error: null };
    const request = { result: undefined as unknown, error: null };
    const act = (act: () => unknown) => {
      // What the connection was as it began.
      const why = this.once ?? this.dead?.later;
      this.once = undefined;
      setTimeout(() => {
        if (why) {
          work.error = why;
          return work.onabort?.();
        }
        request.result = act();
        work.oncomplete?.();
      }, 5);
      return request;
    };
    return Object.assign(work, {
      objectStore: () => ({
        put: (value: { id: string }) => act(() => void held.set(value.id, structuredClone(value))),
        delete: (id: string) => act(() => void held.delete(id)),
        getAll: () => act(() => [...held.values()]),
      }),
    });
  }
}
const held = new Map<string, { id: string; n?: number }>();
let opened: Connection[] = [];
/** What is wrong with the connections, in the order they are opened. */
let faults: Connection["dead"][] = [];

const path = "../../src/client/lib/idb.ts";
const { openStore } = (await import(path)) as typeof import("../../src/client/lib/idb.ts");
const open = () => openStore<{ id: string; n?: number }>("db", "store", "id");
const died = (name: string) => new DOMException("The database connection is closing.", name);

beforeEach(() => {
  held.clear();
  opened = [];
  faults = [];
  vi.stubGlobal("indexedDB", {
    open: () => {
      const result = new Connection();
      result.dead = faults[opened.length];
      opened.push(result);
      const request = { result, onsuccess: undefined as (() => void) | undefined };
      setTimeout(() => request.onsuccess?.());
      return request;
    },
  });
});
afterEach(() => vi.unstubAllGlobals());

it.each(["start", "later"] as const)("opens a connection that died again, and does it once more (%s)", async (when) => {
  const store = open();
  await store.put({ id: "a" });
  (opened[0] as Connection).dead = { [when]: died(when === "start" ? "InvalidStateError" : "UnknownError") };
  await store.put({ id: "b" });
  expect([...held.keys()]).toEqual(["a", "b"]);
  await store.put({ id: "c" });
  expect(opened).toHaveLength(2);
  expect(opened[0]?.close).toHaveBeenCalled();
});

it.each(["onclose", "onversionchange"] as const)("forgets a connection on %s", async (event) => {
  const store = open();
  await store.put({ id: "a" });
  opened[0]?.[event]?.();
  await store.put({ id: "b" });
  expect(opened).toHaveLength(2);
});

it("gives up after the second time, and starts anew with the next thing", async () => {
  faults = [{ start: died("InvalidStateError") }, { start: died("InvalidStateError") }];
  const store = open();
  await expect(store.put({ id: "a" })).rejects.toThrow("closing");
  await store.put({ id: "b" });
  expect([...held.keys()]).toEqual(["b"]);
});

it("doesn't try again when the device is full", async () => {
  faults = [{ later: died("QuotaExceededError") }];
  await expect(open().put({ id: "a" })).rejects.toThrow();
  expect(opened).toHaveLength(1);
});

it("keeps the order when the first is done once more", async () => {
  const store = open();
  await store.put({ id: "a", n: 0 });
  (opened[0] as Connection).once = died("UnknownError");
  await Promise.all([store.put({ id: "a", n: 1 }), store.put({ id: "a", n: 2 })]);
  (opened[1] as Connection).once = died("UnknownError");
  await Promise.all([store.put({ id: "b" }), store.delete("b")]);
  expect(await store.all()).toEqual([{ id: "a", n: 2 }]);
  expect(opened).toHaveLength(3);
});
