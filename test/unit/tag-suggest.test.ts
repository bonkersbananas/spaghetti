import { describe, expect, it } from "vitest";
import { BURST_MS, fromBurst, namesTag, type SuggestFor, suggestTags } from "../../src/shared/tag-suggest.ts";

const HOUR = 60 * 60 * 1000;
const at = 1_800_000_000_000;
let n = 0;
const item = (fields: Partial<SuggestFor>): SuggestFor => ({
  id: `i${n++}`,
  title: null,
  note: "",
  tags: [],
  createdBy: "marie",
  createdAt: at,
  ...fields,
});

describe("suggested tags", () => {
  it("names a tag only as a word of its own, in any case", () => {
    expect(namesTag("Badge holder from 40c3, folds flat", "40C3")).toBe(true);
    expect(namesTag("A gifted kid", "Gift")).toBe(false);
    expect(namesTag("for the kitchen drawer", "Kitchen")).toBe(true);
    expect(namesTag("Hackcenter table at the congress", "hackcenter table")).toBe(true);
    // Too short to mean much in a note.
    expect(namesTag("PLA bracket", "PLA")).toBe(true);
    expect(namesTag("3D printed", "3D")).toBe(false);
  });

  it("offers a tag in use that the idea's words name", () => {
    const others = [item({ tags: ["Kitchen"] }), item({ tags: ["40C3"], createdAt: at - 30 * 24 * HOUR })];
    const idea = item({ note: "Knob for the kitchen oven", createdAt: at + 10 * 24 * HOUR });
    expect(suggestTags(idea, others)).toEqual([{ key: "kitchen", label: "Kitchen", source: "words" }]);
  });

  it("offers the tags of the same person's idea just before, within the burst", () => {
    const first = item({ tags: ["40C3"], createdAt: at });
    const someoneElse = item({ tags: ["Gifts"], createdBy: "carl", createdAt: at + 10 * 60_000 });
    const next = item({ createdAt: at + 20 * 60_000 });
    expect(fromBurst(next, [first, someoneElse, next])).toEqual(["40C3"]);
    expect(suggestTags(next, [first, someoneElse])).toEqual([{ key: "40c3", label: "40C3", source: "burst" }]);
    // The idea just before decides: an untagged one in between ends the run.
    const between = item({ createdAt: at + 15 * 60_000 });
    expect(suggestTags(next, [first, between])).toEqual([]);
    // A print the printer started in between, or an agent's capture, doesn't break the run.
    const print = item({ createdAt: at + 17 * 60_000, fromPrinter: true });
    const agent = item({ createdAt: at + 18 * 60_000, createdVia: "agent-1" });
    expect(suggestTags(next, [first, print, agent]).map((one) => one.label)).toEqual(["40C3"]);
    // Too long after: no burst.
    expect(suggestTags(item({ createdAt: at + BURST_MS + 1 }), [first])).toEqual([]);
  });

  it("adds Claude's offer, never one the idea has or that was dismissed, and at most two", () => {
    const others = [item({ tags: ["Kitchen", "Gifts", "40C3"] })];
    const idea = item({
      note: "Kitchen gifts",
      createdAt: at + 10 * 24 * HOUR,
      tagOffers: [{ label: "40c3", why: "the logo" }],
    });
    expect(suggestTags(idea, others).map((one) => [one.label, one.source])).toEqual([
      ["Gifts", "words"],
      ["Kitchen", "words"],
    ]);
    const kept = { ...idea, tags: ["kitchen"], dismissedTags: ["gifts"] };
    expect(suggestTags(kept, others)).toEqual([{ key: "40c3", label: "40C3", source: "claude", why: "the logo" }]);
    // Full: nothing more could be taken, so nothing is offered.
    const full = { ...idea, tags: Array.from({ length: 12 }, (_, index) => `tag ${index}`) };
    expect(suggestTags(full, others)).toEqual([]);
  });
});
