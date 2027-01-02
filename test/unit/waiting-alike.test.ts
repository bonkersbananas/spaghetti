import { describe, expect, it } from "vitest";
import { waitingAlikeKey } from "../../src/shared/waiting-alike.ts";

const print = {
  itemId: "build",
  outcome: null,
  endedAt: 1000 as number | null,
  note: "",
  failureTags: [] as string[],
  successNotes: [] as string[],
  parts: [] as unknown[],
  settings: { layerHeight: 0.2, estimatedMinutes: 40, filaments: [{ type: "PLA", colorHex: "#fff", grams: 12 }] },
  fromPrinter: true,
  startedBy: null as string | null,
  print: { name: "desk-hook", plate: 1 },
  suggestedFailureTag: null as string | null,
  photoRead: null as { status: "read" | "reading"; outcome: "success" | "failed" | null } | null,
};
const key = (change: Record<string, unknown> = {}, ownWords = false) =>
  waitingAlikeKey({ ...print, ...change }, ownWords);

describe("what counts as the same print, waiting for its answer", () => {
  it("is the same for a copy, another day, another slot and another measured time", () => {
    expect(key()).not.toBeNull();
    expect(key({ print: { name: "desk-hook(2)", plate: 1 } })).toBe(key());
    expect(key({ endedAt: 5000 })).toBe(key());
    expect(
      key({
        settings: {
          ...print.settings,
          actualMinutes: 44,
          filaments: [{ type: "PLA", colorHex: "#fff", grams: 12, amsSlot: "A3" } as never],
        },
      }),
    ).toBe(key());
  });

  it("differs for another build, name, plate, starter or chosen setting", () => {
    for (const change of [
      { itemId: "other" },
      { print: { name: "desk-hook-v2", plate: 1 } },
      { print: { name: "desk-hook", plate: 2 } },
      { startedBy: "sam" },
      { settings: { ...print.settings, layerHeight: 0.12 } },
      { settings: { ...print.settings, filaments: [{ type: "PLA", colorHex: "#000", grams: 12 }] } },
      // Scaled under the same name: another weight.
      { settings: { ...print.settings, filaments: [{ type: "PLA", colorHex: "#fff", grams: 15 }] } },
    ])
      expect(key(change), JSON.stringify(change)).not.toBe(key());
  });

  it("is on its own when anything says it may have gone differently, or it isn't waiting", () => {
    expect(key({ note: "wobbled" })).toBeNull();
    expect(key({ failureTags: ["warping"] })).toBeNull();
    expect(key({ successNotes: ["clean"] })).toBeNull();
    expect(key({ parts: [{}] })).toBeNull();
    expect(key({ suggestedFailureTag: "spaghetti" })).toBeNull();
    expect(key({ photoRead: { status: "read", outcome: "failed" } })).toBeNull();
    expect(key({}, true)).toBeNull();
    // Still on the bed, answered already, or not the printer's.
    expect(key({ endedAt: null })).toBeNull();
    expect(key({ outcome: "success" as never })).toBeNull();
    expect(key({ fromPrinter: false })).toBeNull();
    expect(key({ print: { name: null as never, plate: 1 } })).toBeNull();
  });

  it("stays together while Claude is still looking, or saw it worked", () => {
    expect(key({ photoRead: { status: "reading", outcome: null } })).toBe(key());
    expect(key({ photoRead: { status: "read", outcome: "success" } })).toBe(key());
  });
});
