import { describe, expect, it } from "vitest";
import { recentTagUses, tagOffers, withoutTag, withTag } from "../../src/shared/idea-tag-edits.ts";
import { cleanTag, filterByTag, MAX_TAG_LENGTH, tagKey, tagUses, tagUsesAmong } from "../../src/shared/idea-tags.ts";

describe("idea tags", () => {
  it("cleans what people type: spaces, a hashtag, commas, length", () => {
    expect(cleanTag("  #40C3 ")).toBe("40C3");
    expect(cleanTag("Gifts,  for   Mila")).toBe("Gifts for Mila");
    expect(cleanTag("##")).toBe("");
    expect(cleanTag(" .. ")).toBe("");
    expect(cleanTag("v1.2")).toBe("v1.2");
    expect(cleanTag("x".repeat(50))).toHaveLength(32);
    expect(tagKey(" #40c3")).toBe(tagKey("40C3"));
  });

  it("adds a tag once in any spelling and takes it off in any spelling", () => {
    expect(withTag(["40C3"], "40c3")).toEqual(["40C3"]);
    expect(withTag(["40C3"], " Gifts ")).toEqual(["40C3", "Gifts"]);
    expect(withTag([], "  ")).toEqual([]);
    expect(withoutTag(["40C3", "Gifts"], "40c3")).toEqual(["Gifts"]);
  });

  it("counts the tags in use, most used first, then by name", () => {
    const uses = tagUses([{ tags: ["Gifts", "gifts"] }, { tags: ["40C3"] }, { tags: ["40c3", "Kitchen"] }, {}]);
    expect(uses.map((use) => [use.label, use.count])).toEqual([
      ["40C3", 2],
      ["Gifts", 1],
      ["Kitchen", 1],
    ]);
  });

  it("counts each tag among the ideas a filter keeps, in the order of all of them", () => {
    const [a, b, c, d] = [{ tags: ["40C3", "Gifts"] }, { tags: ["40C3"] }, { tags: ["Gifts"] }, { tags: ["Gifts"] }];
    const all = [a, b, c, d];
    expect(tagUsesAmong(all, [a, b]).map((use) => [use.label, use.count])).toEqual([
      ["Gifts", 1],
      ["40C3", 2],
    ]);
    expect(tagUsesAmong(all, [c]).map((use) => [use.label, use.count])).toEqual([
      ["Gifts", 1],
      ["40C3", 0],
    ]);
  });

  it("clips a tag at the limit the tag field stops at", () => {
    const long = "Chaos Communication Congress 2026";
    expect([...long]).toHaveLength(33);
    expect(cleanTag(long)).toBe("Chaos Communication Congress 202");
    expect([...cleanTag("x".repeat(80))]).toHaveLength(MAX_TAG_LENGTH);
  });

  it("filters to only a tag, or to all but it", () => {
    const items = [{ id: 1, tags: ["40C3"] }, { id: 2, tags: ["Gifts"] }, { id: 3 }];
    expect(filterByTag(items, null).map((item) => item.id)).toEqual([1, 2, 3]);
    expect(filterByTag(items, { key: "40c3", mode: "only" }).map((item) => item.id)).toEqual([1]);
    expect(filterByTag(items, { key: "40c3", mode: "hide" }).map((item) => item.id)).toEqual([2, 3]);
  });

  it("offers tags that start with what is typed first, leaving the idea's own out", () => {
    const uses = tagUses([{ tags: ["40C3", "Gifts", "Gift wrap", "Regifting"] }, { tags: ["Gifts"] }]);
    expect(tagOffers(uses, "gif").map((use) => use.label)).toEqual(["Gifts", "Gift wrap", "Regifting"]);
    expect(tagOffers(uses, "", ["gifts"]).map((use) => use.label)).toEqual(["40C3", "Gift wrap", "Regifting"]);
  });

  it("orders the tags in use by the newest idea that carries each, then most used", () => {
    const uses = recentTagUses([
      { createdAt: 1, tags: ["40C3"] },
      { createdAt: 2, tags: ["40C3"] },
      { createdAt: 3, tags: ["Gifts"] },
      { createdAt: 5, tags: ["Kitchen", "Desk"] },
      { createdAt: 4, tags: ["Kitchen"] },
      { createdAt: 6 },
    ]);
    expect(uses.map((use) => [use.label, use.count])).toEqual([
      ["Kitchen", 2],
      ["Desk", 1],
      ["Gifts", 1],
      ["40C3", 2],
    ]);
  });
});
