import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** lib/up-next.ts: what the answer of a tap on Up next may put back, after other answers landed before it. */
let give: (upNext: number | null, updatedAt: number) => void = () => undefined;
vi.mock("../../src/client/lib/api.ts", () => ({
  api: () =>
    new Promise((resolve) => {
      give = (upNext, updatedAt) => resolve({ item: { id: "a", upNext, updatedAt } });
    }),
}));
vi.mock("../../src/client/lib/read-only.ts", () => ({ canEdit: () => true }));
vi.mock("../../src/client/lib/couldnt.ts", () => ({ couldnt: () => undefined }));
vi.mock("@/lib/couldnt", () => ({ couldnt: () => undefined }));
vi.mock("@/components/ui/Toast", () => ({ toast: { undo: () => undefined } }));
type Cached = { id: string; stage: string; upNext: number | null; updatedAt: number; archivedAt: number | null };
vi.mock("../../src/client/lib/items.ts", () => ({
  itemKeys: { list: (name: string) => ["items", "list", name] },
  cachedItem: (client: QueryClient) => client.getQueryData<Cached[]>(["items", "list", "ideas"])?.[0],
  patchCachedItem: (client: QueryClient, _id: string, change: (item: Cached) => Cached) =>
    client.setQueryData<Cached[]>(["items", "list", "ideas"], (items) => items?.map(change)),
}));
const path = "../../src/client/lib/up-next.ts";
const { setUpNext } = (await import(path)) as {
  setUpNext: (client: QueryClient, item: { id: string; upNext: number | null }, on: boolean) => void;
};

const client = new QueryClient();
const read = (changes: Partial<Cached>) =>
  client.setQueryData<Cached[]>(
    ["items", "list", "ideas"],
    [{ id: "a", stage: "idea", upNext: null, updatedAt: 10, archivedAt: null, ...changes }],
  );
const shown = () => client.getQueryData<Cached[]>(["items", "list", "ideas"])?.[0]?.upNext;

describe("the answer of a tap on Up next", () => {
  beforeEach(() => {
    read({});
    setUpNext(client, { id: "a", upNext: null }, true);
    expect(shown()).toBe(1);
  });

  it("puts the tap back after a read from before it", async () => {
    read({ updatedAt: 10 });
    give(3, 20);
    await vi.waitFor(() => expect(shown()).toBe(3));
  });

  it.each([null, 5])("leaves the other person's newer place (%s) as a read after it says", async (place) => {
    read({ upNext: place, updatedAt: 30 });
    give(3, 20);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(shown()).toBe(place);
  });

  it("doesn't queue an idea that was started meanwhile", async () => {
    read({ stage: "building", updatedAt: 10 });
    give(3, 20);
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(shown()).toBeNull();
  });
});
