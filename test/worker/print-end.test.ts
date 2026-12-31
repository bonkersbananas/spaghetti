import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NewTokenResponse } from "../../src/shared/agents.ts";
import type { AttemptResponse, ItemResponse, PrinterResponse } from "../../src/shared/api.ts";
import { addUser, request, resetDb, signIn } from "./helpers.ts";

/** Ends the bridge tells of late, because its computer napped (decision 0111). */

const MIN = 60_000;
const T = Date.parse("2026-12-20T10:00:00Z");
let cookie: string;
let token: string;

/** Minutes after T. */
const at = (minute: number) => vi.setSystemTime(T + minute * MIN);
const uuid = () => crypto.randomUUID();
const asBridge = (path: string, init: RequestInit & { json?: unknown } = {}) =>
  request(path, { ...init, headers: { Authorization: `Bearer ${token}`, Origin: "http://printer.test" } });
const tell = async (json: unknown) =>
  (await asBridge("/api/printer/bridge", { method: "PUT", json })).json<PrinterResponse>();

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  at(0);
  await resetDb();
  await addUser("alex", "correct horse", "Alex Rivera", "tomato");
  cookie = await signIn("alex", "correct horse");
  const made = await request("/api/agents", {
    method: "POST",
    json: { name: "Printer bridge", scopes: ["read", "attempts", "printer"] },
    cookie,
  });
  token = (await made.json<NewTokenResponse>()).token;
  await tell({ printerState: "idle" });
});
afterEach(() => vi.useRealTimers());

/** A print filed as the bridge files one: a build of its own, and what the printer said as it was first seen. */
async function startPrint(name: string, left: number | null) {
  const itemId = uuid();
  const attemptId = uuid();
  await asBridge("/api/items", { method: "POST", json: { id: itemId, title: name, stage: "building" } });
  const response = await asBridge(`/api/items/${itemId}/attempts`, {
    method: "POST",
    json: { id: attemptId, printedAt: Date.now(), print: { name, estimateMinutes: left } },
  });
  expect(response.status).toBe(201);
  return { itemId, attemptId, startedAt: Date.now() };
}
type Print = Awaited<ReturnType<typeof startPrint>>;

const report = (print: Print, remainingMinutes: number, printerState = "printing") =>
  tell({ printerState, progress: { attemptId: print.attemptId, percent: 50, remainingMinutes } });

/** The end as the installed bridge sends it: the moment it heard of it, and the minutes from that. */
async function end(print: Print, minute: number, tag: string | null = null) {
  at(minute);
  const response = await asBridge(`/api/attempts/${print.attemptId}`, {
    method: "PATCH",
    json: {
      endedAt: Date.now(),
      suggestedFailureTag: tag,
      settingsMerge: { set: { actualMinutes: Math.round((Date.now() - print.startedAt) / MIN) } },
    },
  });
  expect(response.status).toBe(200);
  return (await response.json<AttemptResponse>()).attempt;
}

const read = async (print: Print) => {
  const response = await request(`/api/items/${print.itemId}`, { cookie });
  const attempt = (await response.json<ItemResponse>()).item.attempts.find((one) => one.id === print.attemptId);
  if (!attempt) throw new Error("No attempt.");
  return attempt;
};
const took = (attempt: { endedAt: number | null; settings: { actualMinutes?: number } }) => ({
  ended: attempt.endedAt === null ? null : (attempt.endedAt - T) / MIN,
  minutes: attempt.settings.actualMinutes,
});

/** A 19-minute print, heard until minute 4 (15 left), then nothing while the computer naps. */
async function napping() {
  const print = await startPrint("clip", 19);
  for (let minute = 1; minute <= 4; minute++) {
    at(minute);
    await report(print, 19 - minute);
  }
  return print;
}

describe("the end of a print the bridge hears of late", () => {
  it("keeps a print heard every minute exactly as the bridge said it", async () => {
    const print = await napping();
    for (let minute = 5; minute <= 18; minute++) {
      at(minute);
      await report(print, 19 - minute);
    }
    // The printer's own numbers stall at the very end: still heard, so still the bridge's word.
    expect(took(await end(print, 20.5))).toEqual({ ended: 20.5, minutes: 21 });
  });

  it("doesn't take a preparing printer's 0 minutes for a finished print", async () => {
    const print = await startPrint("clip", null);
    await report(print, 0);
    expect(took(await end(print, 29))).toEqual({ ended: 29, minutes: 29 });
  });

  it("goes back to when the printer expected to be done", async () => {
    const print = await napping();
    expect(took(await end(print, 29))).toEqual({ ended: 19, minutes: 19 });
  });

  it("isn't fooled by the status that comes before the end, or the one after", async () => {
    const print = await napping();
    at(29);
    await tell({ printerState: "offline", progress: null });
    // The waking bridge's old state, twice: its own timer and its wake watcher.
    await report(print, 15);
    await report(print, 14);
    await tell({ printerState: "finished", progress: null });
    expect(took(await end(print, 29))).toEqual({ ended: 19, minutes: 19 });
    await tell({ printerState: "finished", progress: null });
    expect(took(await read(print))).toEqual({ ended: 19, minutes: 19 });
  });

  it("goes by the word of the last nap's wake, counted down", async () => {
    const print = await startPrint("vase", 60);
    await report(print, 60);
    at(16);
    await report(print, 60);
    at(16.5);
    await report(print, 44);
    at(32);
    await report(print, 28);
    expect(took(await end(print, 75))).toEqual({ ended: 60, minutes: 60 });
  });

  it("changes nothing when the same end is told again, even after the next print began", async () => {
    const print = await napping();
    await end(print, 29);
    at(30);
    await report(await startPrint("lid", 50), 50);
    expect(took(await end(print, 45))).toEqual({ ended: 19, minutes: 19 });
  });

  it("leaves the bridge's words on a print that failed, was cancelled or paused", async () => {
    const failed = await napping();
    expect(took(await end(failed, 29, "other"))).toEqual({ ended: 29, minutes: 29 });
    at(30);
    const paused = await startPrint("lid", 50);
    await report(paused, 40, "paused");
    expect(took(await end(paused, 90))).toEqual({ ended: 90, minutes: 60 });
  });

  it("replaces the minutes the sheet guessed as it was answered", async () => {
    const print = await napping();
    at(40);
    await request(`/api/attempts/${print.attemptId}`, {
      method: "PATCH",
      json: { outcome: "success", settingsMerge: { set: { actualMinutes: 40 } } },
      cookie,
    });
    expect(took(await end(print, 41))).toEqual({ ended: 19, minutes: 19 });
  });

  it("never writes over a person's own minutes", async () => {
    const print = await napping();
    await request(`/api/attempts/${print.attemptId}`, {
      method: "PATCH",
      json: { outcome: "success", settingsMerge: { set: { actualMinutes: 18 } } },
      cookie,
    });
    expect(took(await end(print, 29))).toEqual({ ended: 19, minutes: 18 });
  });
});

describe("a print swept off the bed by the next one", () => {
  async function next(minute: number) {
    at(minute);
    const print = await startPrint("lid", 50);
    await report(print, 50);
    return print;
  }

  it("ends when the printer expected it, with its length", async () => {
    const print = await napping();
    await next(33);
    expect(took(await read(print))).toEqual({ ended: 19, minutes: 19 });
  });

  it("goes by what was left as it was first seen when no progress was heard", async () => {
    const print = await startPrint("clip", 12);
    await next(33);
    expect(took(await read(print))).toEqual({ ended: 12, minutes: 12 });
  });

  it("has no length when the next one began before it could have been done", async () => {
    const print = await napping();
    await next(10);
    expect(took(await read(print))).toEqual({ ended: 10, minutes: undefined });
  });

  it("has no length when it was paused at the last word, or nothing says how long", async () => {
    const paused = await startPrint("clip", 12);
    await report(paused, 8, "paused");
    await next(33);
    expect(took(await read(paused))).toEqual({ ended: 33, minutes: undefined });
    const unknown = await startPrint("hook", null);
    await next(70);
    expect(took(await read(unknown))).toEqual({ ended: 70, minutes: undefined });
  });

  it("keeps the server's own bookkeeping to itself", async () => {
    await napping();
    at(40);
    const { bridge } = await tell({});
    expect(bridge).not.toHaveProperty("lastPrint");
    expect(bridge).not.toHaveProperty("wokeAt");
  });
});

describe("what the Printer page is told", () => {
  it("that the Mac naps, after two silences in one print", async () => {
    const print = await startPrint("vase", 200);
    await report(print, 200);
    at(16);
    await report(print, 184);
    at(32);
    const { bridge } = await report(print, 168);
    expect(bridge?.nappedAt).toBe(T + 32 * MIN);
    expect(bridge).not.toHaveProperty("naps");
  });

  it("no newer a progress than the word a waking bridge repeats", async () => {
    const print = await napping();
    at(20);
    const { bridge } = await report(print, 15);
    expect(bridge?.progress?.at).toBe(T + 4 * MIN);
  });
});
