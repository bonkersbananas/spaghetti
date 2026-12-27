import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

/** lib/older-answers.ts: an answer the server read before a change made here never undoes it. */
type Module = typeof import("../../src/client/lib/older-answers.ts");
let lib: Module;
let client: QueryClient;
const key = ["items", "detail", "a"];
beforeEach(async () => {
  vi.resetModules();
  lib = await import("../../src/client/lib/older-answers.ts");
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

/** Answers given by hand, in the order they were asked for. */
function server() {
  const asked: Array<(answer: string) => void> = [];
  return { asked, ask: () => new Promise<string>((resolve) => asked.push(resolve)) };
}
const soon = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("askAfterChanges", () => {
  it("takes an answer nothing overtook", async () => {
    client.setQueryData(key, "shown");
    const { asked, ask } = server();
    const read = lib.askAfterChanges(client, key, "a", ask);
    await soon();
    asked[0]?.("new");
    expect(await read).toBe("new");
    expect(asked).toHaveLength(1);
  });

  it("asks again when the item was changed here since it asked, not when another one was", async () => {
    client.setQueryData(key, "shown");
    const { asked, ask } = server();
    const read = lib.askAfterChanges(client, key, "a", ask);
    await soon();
    lib.changedHere("a");
    asked[0]?.("old");
    await soon();
    expect(asked).toHaveLength(2);
    lib.changedHere("b");
    asked[1]?.("new");
    expect(await read).toBe("new");
  });

  it("waits for a write on its way before it asks", async () => {
    client.setQueryData(key, "shown");
    const over = lib.writeStarts("/items/a/tags/Kitchen", undefined);
    const { asked, ask } = server();
    const read = lib.askAfterChanges(client, key, "a", ask);
    await soon();
    expect(asked).toHaveLength(0);
    over?.();
    await soon();
    asked[0]?.("new");
    expect(await read).toBe("new");
  });

  it("asks a list again after a change of any item", async () => {
    client.setQueryData(["items", "list", "ideas"], "shown");
    const { asked, ask } = server();
    const read = lib.askAfterChanges(client, ["items", "list", "ideas"], undefined, ask);
    await soon();
    lib.changedHere("b");
    asked[0]?.("old");
    await soon();
    asked[1]?.("new");
    expect(await read).toBe("new");
  });

  it("waits for a move from another idea and for a file's settings, whose paths don't name the build", async () => {
    client.setQueryData(key, "shown");
    for (const path of ["/items/b/move", "/items/b/unmove", "/files/f"]) {
      const over = lib.writeStarts(path, "{}");
      const { asked, ask } = server();
      const read = lib.askAfterChanges(client, key, "a", ask);
      await soon();
      expect(asked, path).toHaveLength(0);
      over?.();
      await soon();
      asked[0]?.("new");
      expect(await read).toBe("new");
    }
  });

  it("shows the first answer at once, and asks again after the write", async () => {
    const over = lib.writeStarts("/items/a", '{"upNext":true}');
    const answers = ["old", "new"];
    const fetch = () =>
      client.fetchQuery({
        queryKey: key,
        queryFn: () => lib.askAfterChanges(client, key, "a", async () => answers.shift() ?? "none"),
      });
    expect(await fetch()).toBe("old");
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    over?.();
    await soon();
    await soon();
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    expect(await fetch()).toBe("new");
  });

  it("holds the reads up no longer than ten seconds for a write nobody answers", async () => {
    vi.useFakeTimers();
    try {
      client.setQueryData(key, "shown");
      lib.writeStarts("/items/a", "{}");
      const read = lib.askAfterChanges(client, key, "a", async () => "as good as any");
      await vi.advanceTimersByTimeAsync(9000);
      const taken = vi.fn();
      void read.then(taken);
      await vi.advanceTimersByTimeAsync(500);
      expect(taken).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1000);
      expect(taken).toHaveBeenCalledWith("as good as any");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("writeStarts", () => {
  it("follows the writes that change an idea or build", () => {
    for (const path of ["/items/a", "/items/a/parts", "/items/up-next/order", "/attempts/x", "/photos/x/restore"])
      expect(lib.writeStarts(path, "{}"), path).toBeTypeOf("function");
  });
  it("leaves out uploads, comments, a draft that keeps its request open, and everything else", () => {
    expect(lib.writeStarts("/items/a/files/f", new FormData())).toBeUndefined();
    for (const path of ["/items/a/comments", "/items/a/draft", "/spools/a", "/session"])
      expect(lib.writeStarts(path, "{}"), path).toBeUndefined();
  });
});
