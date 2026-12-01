import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { api, toast } = vi.hoisted(() => ({
  api: vi.fn(),
  toast: { message: vi.fn(), error: vi.fn(), undo: vi.fn() },
}));
vi.mock("../../src/client/lib/api", () => {
  class ApiError extends Error {
    status = 404;
  }
  return { ApiError, api, wasAnswered: () => false, notifyReplay: () => undefined };
});
vi.mock("@/components/ui/Toast", () => ({ toast }));
vi.mock("../../src/client/lib/read-only", () => ({ canEdit: () => true }));

// Imported by variable paths: these modules use the app's "@/" alias, which this project's type check doesn't map.
const movesPath = "../../src/client/lib/print-moves";
const itemsPath = "../../src/client/lib/items";
const { moveAttempt } = (await import(movesPath)) as {
  moveAttempt: (queryClient: QueryClient, options: Record<string, unknown>) => boolean;
};
const { itemKeys } = (await import(itemsPath)) as { itemKeys: { detail: (id: string) => unknown[] } };

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  stage: "building",
  title: id,
  note: "",
  forWhom: null,
  twistId: null,
  parts: [],
  files: [],
  reactions: [],
  photos: [],
  attempts: [],
  createdAt: 1,
  updatedAt: 1,
  startedAt: 1,
  ...over,
});

describe("moving a print out of a printer's build that a rule beyond the guess takes with it", () => {
  const queryClient = new QueryClient();
  beforeEach(() => {
    api.mockReset();
    toast.undo.mockReset();
    queryClient.clear();
  });

  // P2 (made for build "p2own") sits in P1's printer build "x": the guess says nothing goes with it.
  const x = item("x", {
    title: "Part one",
    attempts: [{ id: "p2", number: 1, print: { ownItemId: "p2own", ownTitle: "Part two" } }],
  });
  const target = item("u");

  it("drops the build the answer says is gone, and follows the print", async () => {
    queryClient.setQueryData(itemKeys.detail("x"), x);
    queryClient.setQueryData(itemKeys.detail("u"), target);
    api.mockResolvedValueOnce({ attempt: { id: "p2", itemId: "u" }, from: null, to: item("u") });
    // Its address answers for the build it was merged into.
    api.mockResolvedValueOnce({ item: { id: "u" } });
    const onGone = vi.fn();
    expect(
      moveAttempt(queryClient, { attempt: x.attempts[0], from: x, to: { item: target }, go: vi.fn(), onGone }),
    ).toBe(true);
    // The guess keeps it until the answer comes.
    expect(queryClient.getQueryData(itemKeys.detail("x"))).toBeTruthy();
    await vi.waitFor(() => expect(onGone).toHaveBeenCalledWith("u"));
    expect(queryClient.getQueryData(itemKeys.detail("x"))).toBeFalsy();
  });

  it("keeps the build the answer says is still there", async () => {
    queryClient.setQueryData(itemKeys.detail("x"), x);
    queryClient.setQueryData(itemKeys.detail("u"), target);
    api.mockResolvedValueOnce({ attempt: { id: "p2", itemId: "u" }, from: item("x"), to: item("u") });
    const onGone = vi.fn();
    moveAttempt(queryClient, { attempt: x.attempts[0], from: x, to: { item: target }, go: vi.fn(), onGone });
    await vi.waitFor(() => expect(queryClient.getQueryData(itemKeys.detail("x"))).toBeTruthy());
    expect(onGone).not.toHaveBeenCalled();
  });

  it("keeps the build when the print was there already (a move sent again) and the build is still there", async () => {
    queryClient.setQueryData(itemKeys.detail("x"), x);
    queryClient.setQueryData(itemKeys.detail("u"), target);
    api.mockResolvedValueOnce({ attempt: { id: "p2", itemId: "u" }, from: null, to: item("u") });
    api.mockResolvedValueOnce({ item: { id: "x" } });
    const onGone = vi.fn();
    moveAttempt(queryClient, { attempt: x.attempts[0], from: x, to: { item: target }, go: vi.fn(), onGone });
    await vi.waitFor(() => expect(api).toHaveBeenCalledTimes(2));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(onGone).not.toHaveBeenCalled();
  });
});
