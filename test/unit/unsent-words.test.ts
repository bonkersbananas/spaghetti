import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "../../src/client/lib/api.ts";

/** lib/unsent-words.ts (docs/save-layer.md): own reasons are kept on the device until the server has answered for them. */
let store: Map<string, string>;
let user: { id: string } | null;
/** What each POST /api/tags does, and the labels sent. */
let answer: (label: string) => Promise<void> = async () => {};
let sent: string[];
const refused = vi.fn();

vi.mock("../../src/client/lib/connection.ts", () => ({ isOnline: () => true, subscribeConnection: () => () => {} }));
vi.mock("../../src/client/lib/queries.ts", () => ({ rememberedUser: () => user }));
vi.mock("../../src/client/lib/outbox.ts", () => ({
  outbox: { getSnapshot: () => ({ entries: [] }), subscribe: () => () => {} },
}));
vi.mock("../../src/client/lib/couldnt.ts", () => ({ couldnt: (...args: unknown[]) => refused(...args) }));
vi.mock("../../src/client/lib/api.ts", async (original) => ({
  ...(await original<typeof import("../../src/client/lib/api.ts")>()),
  api: async (_path: string, { json }: { json: { kind: string; label: string } }) => {
    sent.push(json.label);
    await answer(json.label);
    return { tag: { kind: json.kind, slug: "slug", label: json.label } };
  },
}));

beforeEach(() => {
  store = new Map();
  user = { id: "one" };
  sent = [];
  answer = async () => {};
  refused.mockClear();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  vi.resetModules();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** A fresh page: the modules start empty, the device's storage stays. */
const page = async () => ({
  ...(await import("../../src/client/lib/unsent-words.ts")),
  ...((await import(sendPath)) as { sendWords: (queryClient: QueryClient) => Promise<void> }),
});
// Not a literal: the node typecheck can't follow the app's "@/" imports behind it, as for the outbox's tests.
const sendPath = "../../src/client/lib/unsent-words-send.ts";

const words = "Föremålet lossnade från plattan";

describe("words the server hasn't confirmed", () => {
  it("keeps them as they were typed, once, for the next visit", async () => {
    const first = await page();
    first.keepWords("failure", "slug", words);
    first.keepWords("failure", "slug", words.toLowerCase());
    vi.resetModules();
    expect((await page()).unsentWords()).toEqual([{ kind: "failure", slug: "slug", label: words, by: "one" }]);
  });

  it("lets go once the server has answered, with the words in the list of tags", async () => {
    const app = await page();
    const queryClient = new QueryClient();
    app.keepWords("failure", "slug", words);
    await app.sendWords(queryClient);
    expect(sent).toEqual([words]);
    expect(app.unsentWords()).toEqual([]);
    expect(queryClient.getQueryData(["tags"])).toEqual([{ kind: "failure", slug: "slug", label: words }]);
  });

  it("drops refused words, and says so", async () => {
    const app = await page();
    answer = async () => {
      throw new ApiError(400, "invalid", "No.");
    };
    app.keepWords("failure", "slug", words);
    await app.sendWords(new QueryClient());
    expect(app.unsentWords()).toEqual([]);
    expect(refused).toHaveBeenCalledOnce();
  });

  it.each([
    ["no answer", new TypeError("Failed to fetch")],
    ["a server error", new ApiError(500, "server_error", "Broke.")],
    ["a sign-out", new ApiError(401, "signed_out", "Who?")],
  ])("keeps them quietly after %s, and sends them again", async (_name, error) => {
    const app = await page();
    answer = async () => {
      throw error;
    };
    app.keepWords("failure", "slug", words);
    await app.sendWords(new QueryClient());
    expect(app.unsentWords()).toHaveLength(1);
    expect(refused).not.toHaveBeenCalled();
    answer = async () => {};
    await vi.advanceTimersByTimeAsync(30_000);
    expect(sent).toEqual([words, words]);
    expect(app.unsentWords()).toEqual([]);
  });

  it("never shows or sends them as another person, and keeps them for their writer", async () => {
    const app = await page();
    app.keepWords("success", "slug", words);
    user = { id: "two" };
    expect(app.unsentWords()).toEqual([]);
    await app.sendWords(new QueryClient());
    expect(sent).toEqual([]);
    user = { id: "one" };
    await app.sendWords(new QueryClient());
    expect(sent).toEqual([words]);
  });

  it("sends words kept while others are on their way", async () => {
    const app = await page();
    const queryClient = new QueryClient();
    let done = () => {};
    answer = () => new Promise((resolve) => (done = resolve));
    app.keepWords("failure", "first", "Först");
    const running = app.sendWords(queryClient);
    app.keepWords("failure", "second", "Sen");
    void app.sendWords(queryClient);
    answer = async () => {};
    done();
    await running;
    expect(sent).toContain("Sen");
    expect(app.unsentWords()).toEqual([]);
  });
});
