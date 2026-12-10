import { describe, expect, it } from "vitest";
import { addedFits, clipText, keepCaptureWords, MAX_NOTE, MAX_TITLE } from "../../src/shared/item-words.ts";

describe("item words", () => {
  it("never cuts an emoji in two", () => {
    const text = `${"a".repeat(9)}🧵b`;
    expect(clipText(text, 10)).toBe("a".repeat(9));
    expect(clipText(text, 11)).toBe(`${"a".repeat(9)}🧵`);
    const { title, note } = keepCaptureWords(`${"x".repeat(MAX_TITLE - 1)}🧵 rest`, "");
    expect(title).toBe("x".repeat(MAX_TITLE - 1));
    expect(note).toBe("🧵 rest");
  });

  it("keeps words as they are when nothing is too long", () => {
    expect(keepCaptureWords("Hook", "A note")).toEqual({ title: "Hook", note: "A note" });
  });

  it("counts words added to an empty note too", () => {
    expect(addedFits("", "x".repeat(MAX_NOTE + 1), "\n\n")).toBe(false);
    expect(addedFits("", "x".repeat(MAX_NOTE), " ")).toBe(true);
    expect(addedFits("note", "x".repeat(MAX_NOTE - 5), " ")).toBe(true);
    expect(addedFits("note", "x".repeat(MAX_NOTE - 4), " ")).toBe(false);
  });
});
