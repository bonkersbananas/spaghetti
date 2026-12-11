import { describe, expect, it } from "vitest";
import { linkLetter } from "../../src/client/components/ui/NoteCardThumb.tsx";
import { modelLetter, modelMarkOf } from "../../src/shared/model-mark.ts";

// linkLetter writes modelLetter's one line out (importing it would bring the link reader onto Search's first load):
// this keeps the two saying the same letter.
describe("linkLetter", () => {
  it.each([
    "https://makerworld.com/en/models/487213-drawer-bins",
    "https://www.printables.com/model/512340-bath-tugboat",
    "https://www.thingiverse.com/thing:12345",
    "https://example.com/files/bracket.stl",
    "https://example.com/files/plaque.3mf",
  ])("gives a model link the model's own letter: %s", (url) => {
    const mark = modelMarkOf(url);
    expect(mark).not.toBeNull();
    if (!mark) return;
    expect(linkLetter(url, mark)).toBe(modelLetter(mark));
  });

  it("gives any other bare link its site's initial, and a note with words none", () => {
    expect(linkLetter("https://www.youtube.com/watch?v=x")).toBe("Y");
    expect(linkLetter("Look at https://example.com")).toBeUndefined();
  });
});
