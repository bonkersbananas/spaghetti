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
const { addTypedWords } = (await import(idea)) as {
  addTypedWords: (id: string, build: never, words: object, from: object) => Promise<unknown>;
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
