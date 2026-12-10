import { beforeEach, describe, expect, it, vi } from "vitest";

const { api, toast } = vi.hoisted(() => ({
  api: vi.fn(),
  toast: { message: vi.fn(), error: vi.fn() },
}));
vi.mock("../../src/client/lib/api", () => {
  class ApiError extends Error {
    status: number;
    code: string;
    constructor(status: number, code: string, message: string) {
      super(message);
      this.status = status;
      this.code = code;
    }
  }
  return { ApiError, api, notifyReplay: () => undefined };
});
vi.mock("@/components/ui/Toast", () => ({ toast }));

// Imported by a variable path: the module uses the app's "@/" alias, which this project's type check doesn't map.
const idea = "../../src/client/lib/idea-moved";
const apiPath = "../../src/client/lib/api";
const { addTypedWords, keptWordsId } = (await import(idea)) as {
  addTypedWords: (
    id: string,
    build: never,
    words: object,
    from: object,
    keep?: (words: object) => Promise<void>,
  ) => Promise<unknown>;
  keptWordsId: (id: string) => Promise<string>;
};
const { ApiError } = (await import(apiPath)) as {
  ApiError: new (status: number, code: string, message: string) => Error;
};

const build = { id: "b", title: "Hook", note: "x" } as never;
const words = { title: null, note: "typed words" };
const from = { title: null, note: "" };

describe("typed words for an idea that was moved", () => {
  beforeEach(() => {
    api.mockReset();
    toast.message.mockReset();
    toast.error.mockReset();
  });

  it("says where the words are when the note is too long, or the server refuses them for good", async () => {
    for (const refusal of [
      new ApiError(409, "too_long", "x"),
      new ApiError(400, "invalid", "x"),
      new ApiError(403, "forbidden", "x"),
    ]) {
      api.mockRejectedValueOnce(refusal);
      expect(await addTypedWords("i", build, words, from)).toBe(build);
    }
    expect(toast.error).toHaveBeenCalledTimes(3);
    expect(toast.error.mock.calls.every((call) => String(call[1]).includes("typed words"))).toBe(true);
  });

  it("keeps words the build's note can't take whole, as an idea of their own, when it is given a way to", async () => {
    const long = { title: null, note: "w".repeat(30_000) };
    const kept: object[] = [];
    api.mockRejectedValueOnce(new ApiError(409, "too_long", "x"));
    expect(await addTypedWords("i", build, long, from, async (w) => void kept.push(w))).toBe(build);
    expect(kept).toEqual([long]);
    expect(toast.message).toHaveBeenCalledWith("Your latest words are in a new idea", expect.any(String));
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("names that idea the same on every try, with an id the server takes", async () => {
    const id = await keptWordsId("5eed0000-0000-4000-8000-000000000001");
    expect(id).toBe(await keptWordsId("5eed0000-0000-4000-8000-000000000001"));
    expect(id).not.toBe(await keptWordsId("5eed0000-0000-4000-8000-000000000002"));
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it("throws what a try could mend, so the create is tried again", async () => {
    for (const error of [
      new ApiError(404, "not_found", "x"),
      new ApiError(409, "conflict", "x"),
      new ApiError(500, "x", "x"),
      new TypeError("offline"),
    ]) {
      api.mockRejectedValueOnce(error);
      await expect(addTypedWords("i", build, words, from)).rejects.toBe(error);
    }
    expect(toast.error).not.toHaveBeenCalled();
  });
});
