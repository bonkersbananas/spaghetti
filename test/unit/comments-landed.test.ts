import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * lib/comments.ts: a thread's answer the server read before a comment landed (a slow answer) doesn't have it, and
 * the comment stays in the thread until a newer answer comes.
 */
let held: { item: string; release: () => void }[];
let posted: Promise<void>[];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

beforeEach(() => {
  held = [];
  posted = [];
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  vi.stubGlobal("navigator", { onLine: true });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const item = /items\/([^/]+)\/comments/.exec(url)?.[1] ?? "";
      if (init?.method === "POST") {
        const body = JSON.parse(String(init.body)) as { id: string; body: string };
        return json({
          comment: {
            id: body.id,
            itemId: item,
            authorId: "me",
            via: null,
            body: body.body,
            createdAt: 5,
            editedAt: null,
          },
        });
      }
      // The answer is read now (without the comment), and arrives when released.
      await new Promise<void>((release) => held.push({ item, release }));
      return json({ comments: [], readAt: null });
    }),
  );
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

vi.mock("@/components/ui/Toast", () => ({ toast: Object.assign(() => undefined, { error: () => undefined }) }));

// Imported by a variable path: the module uses the app's "@/" alias, which this project's type check doesn't map.
const path = "../../src/client/lib/comments";
type Thread = { comments: { body: string }[] };
const load = async () => {
  const comments = (await import(path)) as {
    commentsQuery: (id: string) => { queryKey: readonly unknown[]; queryFn: never };
    sendComment: (client: QueryClient, itemId: string, me: string, text: string) => boolean;
  };
  const queryClient = new QueryClient();
  const fetchThread = (id: string) =>
    queryClient.fetchQuery({ ...comments.commentsQuery(id), staleTime: 0 } as never) as Promise<Thread>;
  return { sendComment: comments.sendComment, fetchThread, queryClient };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

describe("a comment that lands while a thread's answer is on its way", () => {
  it("stays in the thread when the slow answer lacks it", async () => {
    const { sendComment, fetchThread, queryClient } = await load();
    const fetching = fetchThread("x");
    await settle();
    sendComment(queryClient, "x", "me", "Too early?");
    await settle();
    held[0]?.release();
    expect((await fetching).comments.map((c) => c.body)).toEqual(["Too early?"]);
  });

  it("is not forgotten when another thread's answer comes first", async () => {
    const { sendComment, fetchThread, queryClient } = await load();
    const slow = fetchThread("x");
    await settle();
    sendComment(queryClient, "x", "me", "Still here");
    await settle();
    const other = fetchThread("y");
    await settle();
    held[1]?.release();
    await other;
    held[0]?.release();
    expect((await slow).comments.map((c) => c.body)).toEqual(["Still here"]);
  });
});
