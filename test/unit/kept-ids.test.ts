import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withoutWords, withWordsBack } from "../../src/client/lib/box.ts";

/** lib/kept-ids.ts (docs/decisions/0083): a send is kept until it is answered; the same thing again goes under its id. */
let store: Map<string, string>;
beforeEach(() => {
  store = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  });
  vi.resetModules();
});
afterEach(() => vi.unstubAllGlobals());

/** A fresh page: the module's memory (what this page is sending) starts empty, the device's storage stays. */
const page = () => import("../../src/client/lib/kept-ids.ts");

describe("kept sends", () => {
  it("keeps a send with its words from the start, until an answer comes", async () => {
    const kept = await page();
    const id = kept.keptId("comment:a:Done", { words: "Done", by: "me", box: true });
    expect(kept.keptSend(id)).toMatchObject({ words: "Done", by: "me" });
    expect(kept.sentId(id, true)).toMatchObject({ id });
    expect(kept.keptSend(id)).toBeUndefined();
  });

  it("gives a second send of the same words from the same page a new id", async () => {
    const kept = await page();
    const first = kept.keptId("comment:a:Done", { words: "Done" });
    expect(kept.keptId("comment:a:Done", { words: "Done" })).not.toBe(first);
    // Both are kept: neither overwrites the other.
    expect(kept.keptSend(first)).toBeDefined();
  });

  it("lists a send whose page went as unsettled on the next page, and the same words there go under its id", async () => {
    const id = (await page()).keptId("comment:a:Done", { words: "Done" });
    vi.resetModules();
    const next = await page();
    expect(next.unsettled("comment:a:").map((send) => send.id)).toEqual([id]);
    expect(next.keptId("comment:a:Done", { words: "Done" })).toBe(id);
    // Now this page sends it: no one else lists it, and another one of the same words is new.
    expect(next.unsettled("comment:a:")).toEqual([]);
    expect(next.keptId("comment:a:Done", { words: "Done" })).not.toBe(id);
  });

  it("gives the same words a new id when the kept one is something else by now, and keeps both", async () => {
    const id = (await page()).keptId("shopping:glue", { words: "Glue" });
    vi.resetModules();
    const next = await page();
    const again = next.keptId("shopping:glue", { words: "Glue" }, (kept) => kept !== id);
    expect(again).not.toBe(id);
    expect(next.unsettled("shopping:").map((send) => send.id)).toEqual([id]);
    expect(next.keptSend(again)).toMatchObject({ words: "Glue" });
  });

  it("lets one page claim a send once", async () => {
    const id = (await page()).keptId("shopping:glue", { words: "Glue" });
    vi.resetModules();
    const next = await page();
    expect(next.claim(id)).toBe(true);
    expect(next.claim(id)).toBe(false);
  });

  it("reuses an id whose words went back, and clears the mark as it goes again", async () => {
    const kept = await page();
    const id = kept.keptId("shopping:glue", { words: "Glue", box: true });
    kept.sentId(id, false);
    expect(kept.keepBack(id, { waiting: true })).toBe(true);
    expect(kept.keptId("shopping:glue", { words: "Glue", box: true })).toBe(id);
    expect(kept.keptSend(id)).not.toHaveProperty("back");
    expect(kept.keptSend(id)).not.toHaveProperty("waiting");
  });

  it("can't put words back for a send another page settled", async () => {
    const kept = await page();
    const id = kept.keptId("comment:a:Done", { words: "Done" });
    vi.resetModules();
    (await page()).sentId(id, true);
    expect(kept.sentId(id, false)).toBeUndefined();
    expect(kept.keepBack(id)).toBe(false);
  });

  it("forgets what the server's list has, but not one deleted here", async () => {
    const kept = await page();
    const landed = kept.keptId("shopping:glue", { words: "Glue" });
    const deleted = kept.keptId("shopping:tape", { words: "Tape" });
    kept.sentId(landed, false);
    kept.sentId(deleted, false);
    kept.updateKept(deleted, { deleted: true });
    expect(kept.forgetLanded([landed, deleted]).map((send) => send.id)).toEqual([landed]);
    expect(kept.keptSend(deleted)).toMatchObject({ deleted: true });
  });

  it("keeps a send still to be made for longer than a day; a send settled by its box only a day", async () => {
    const now = Date.now();
    const kept = await page();
    const waiting = kept.keptId("comment:a:Old", { words: "Old" });
    const back = kept.keptId("comment:a:Back", { words: "Back" });
    kept.sentId(waiting, false);
    kept.sentId(back, false);
    kept.keepBack(back);
    vi.spyOn(Date, "now").mockReturnValue(now + 25 * 60 * 60 * 1000);
    kept.keptId("comment:a:New", { words: "New" });
    expect(kept.keptSend(waiting)).toBeDefined();
    expect(kept.keptSend(back)).toBeUndefined();
    vi.restoreAllMocks();
  });

  it("gives the other person's same words on a shared device a new id", async () => {
    const id = (await page()).keptId("comment:a:Done", { words: "Done", by: "alex" });
    vi.resetModules();
    const next = await page();
    expect(next.keptId("comment:a:Done", { words: "Done", by: "sam" })).not.toBe(id);
    expect(next.keptId("comment:a:Done", { words: "Done", by: "alex" })).toBe(id);
  });

  it("never forgets for its age a line waiting for its field, or a delete still to make", async () => {
    const now = Date.now();
    const kept = await page();
    const waiting = kept.keptId("shopping:glue", { words: "Glue", box: true });
    const deleted = kept.keptId("shopping:tape", { words: "Tape" });
    kept.sentId(waiting, false);
    kept.sentId(deleted, false);
    kept.keepBack(waiting, { waiting: true });
    kept.updateKept(deleted, { deleted: true });
    vi.spyOn(Date, "now").mockReturnValue(now + 3 * 24 * 60 * 60 * 1000);
    kept.keptId("shopping:other", { words: "Other" });
    expect(kept.keptSend(waiting)).toMatchObject({ waiting: true });
    expect(kept.keptSend(deleted)).toMatchObject({ deleted: true });
    expect(kept.isOld({ at: now })).toBe(true);
    vi.restoreAllMocks();
  });

  it("reads what the first version kept (one id per thing)", async () => {
    store.set("spaghetti:kept-ids", JSON.stringify({ "shopping:glue": { id: "old-id", at: Date.now(), back: true } }));
    const kept = await page();
    expect(kept.keptId("shopping:glue", { words: "Glue" })).toBe("old-id");
  });
});

describe("waiting words", () => {
  it("start their day in the box when they go in, so an old send isn't forgotten at once", async () => {
    const now = Date.now();
    const kept = await page();
    const { boxes } = await import("../../src/client/lib/box.ts");
    const { putBack, takeWaiting } = await import("../../src/client/lib/put-back.ts");
    const box = boxes({ key: (name) => name, load: () => "", save: () => undefined });
    const id = kept.keptId("comment:a:Done", { words: "Done", by: "alex", box: true });
    kept.sentId(id, false);
    box.focus("a", true);
    // Sent two days ago; the box was busy then: the words wait.
    vi.spyOn(Date, "now").mockReturnValue(now + 2 * 24 * 60 * 60 * 1000);
    expect(putBack(box, "a", id, "Done")).toBe(false);
    box.focus("a", false);
    takeWaiting(box, "a", "comment:a:", "alex");
    expect(box.read("a")).toBe("Done");
    // Written again on its own (another send), the record stays: the thread can still take the words out.
    kept.keptId("comment:a:Other", { words: "Other", by: "alex" });
    expect(kept.keptSend(id)).toMatchObject({ back: true, words: "Done" });
    vi.restoreAllMocks();
  });
});

describe("words back in the box", () => {
  it("go ahead of what was typed since, on a line of their own", () => {
    expect(withWordsBack("", "Done")).toBe("Done");
    expect(withWordsBack("with the brim", "Done")).toBe("Done\nwith the brim");
  });

  it("come out once, only as they went back", () => {
    expect(withoutWords("Done", "Done")).toBe("");
    expect(withoutWords("Done\nDone with the brim", "Done")).toBe("Done with the brim");
    expect(withoutWords("Done with the brim", "Done")).toBe("Done with the brim");
    expect(withoutWords("Done and dusted", "Done")).toBe("Done and dusted");
  });
});
