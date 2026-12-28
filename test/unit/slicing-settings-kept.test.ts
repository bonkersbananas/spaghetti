import { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AttemptFile, Item } from "../../src/shared/api.ts";
import { DEFAULT_SLICING } from "../../src/shared/slicing/defaults.ts";
import type { SlicingSettings } from "../../src/shared/slicing/settings.ts";

/**
 * lib/slicing/jobs.ts: new settings are on the card at once and sent when the taps pause. An answer the server read
 * before it had them (lib/older-answers.ts) never puts the old ones back, during the pause or while they are saved.
 */
vi.mock("@/components/ui/Toast", () => ({ toast: { error: vi.fn(), undo: vi.fn(), message: vi.fn() } }));

const SAVE_MS = 1500;
const settings = (layerHeight: number) => ({ ...DEFAULT_SLICING, layerHeight });
const model = { id: "f", name: "cube.stl", kind: "model", slicing: settings(0.2) } as unknown as AttemptFile;
const target: Target = { itemId: "a", attemptId: null };
const key = ["items", "detail", "a"];

/** What the server has, and how many times it was sent settings. */
let saved: Item;
let sent = 0;
let refuse = false;
let client: QueryClient;
// By a path the type check doesn't follow: the module uses the app's aliases.
const jobsPath: string = "../../src/client/lib/slicing/jobs.ts";
type Target = { itemId: string; attemptId: null };
let jobs: {
  CHANGE_PAUSE_MS: number;
  changeSlicing: (client: QueryClient, change: { target: Target; file: AttemptFile; next: SlicingSettings }) => void;
  keepSlice: (client: QueryClient, target: Target, file: AttemptFile) => void;
  cancelSlice: (fileId: string) => void;
};
let ask: () => Promise<unknown>;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  jobs = (await import(jobsPath)) as typeof jobs;
  const { askAfterChanges } = await import("../../src/client/lib/older-answers.ts");
  client = new QueryClient();
  saved = { id: "a", stage: "idea", title: "Cube", files: [model], attempts: [] } as unknown as Item;
  sent = 0;
  refuse = false;
  client.setQueryData(key, saved);
  // A read that starts now, with an answer that is what the server has now.
  ask = () => client.fetchQuery({ queryKey: key, queryFn: () => askAfterChanges(client, key, "a", async () => saved) });
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    sent += 1;
    await new Promise((resolve) => setTimeout(resolve, SAVE_MS));
    if (refuse) return Response.json({ error: { code: "invalid", message: "No." } }, { status: 400 });
    const file = { ...model, ...JSON.parse(init.body as string) };
    saved = { ...saved, files: [file] };
    return Response.json({ file });
  });
});
afterEach(() => {
  client.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const height = () => client.getQueryData<Item>(key)?.files?.[0]?.slicing?.layerHeight;
function choose(layerHeight: number) {
  const file = client.getQueryData<Item>(key)?.files?.[0] as AttemptFile;
  jobs.changeSlicing(client, { target, file, next: settings(layerHeight) });
  // Only the settings matter here: nothing is sliced.
  jobs.cancelSlice("f");
}

it("keeps new settings over older answers through the pause and the save, then takes the server's", async () => {
  choose(0.28);
  await vi.advanceTimersByTimeAsync(200);
  await ask();
  expect(height()).toBe(0.28);
  // Another tap within the pause takes the first one's place.
  choose(0.12);
  await vi.advanceTimersByTimeAsync(300);
  await ask();
  expect(height()).toBe(0.12);
  await vi.advanceTimersByTimeAsync(jobs.CHANGE_PAUSE_MS);
  expect(sent).toBe(1);
  await ask();
  expect(height()).toBe(0.12);
  await vi.advanceTimersByTimeAsync(SAVE_MS);
  // Saved: what the other phone picks from now on shows.
  saved = { ...saved, files: [{ ...model, slicing: settings(0.24) }] };
  await ask();
  expect(height()).toBe(0.24);
});

it("lets go of settings that were taken back or refused", async () => {
  choose(0.28);
  jobs.keepSlice(client, target, model);
  await vi.advanceTimersByTimeAsync(SAVE_MS + 10);
  expect(sent).toBe(1);
  saved = { ...saved, files: [{ ...model, slicing: settings(0.24) }] };
  await ask();
  expect(height()).toBe(0.24);

  refuse = true;
  choose(0.28);
  await vi.advanceTimersByTimeAsync(jobs.CHANGE_PAUSE_MS + SAVE_MS + 10);
  expect(height()).toBe(0.24);
  saved = { ...saved, files: [{ ...model, slicing: settings(0.16) }] };
  await ask();
  expect(height()).toBe(0.16);
});
