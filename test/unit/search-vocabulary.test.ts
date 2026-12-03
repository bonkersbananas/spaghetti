import { describe, expect, it } from "vitest";
import { isPrintVocabulary, tagLabelWords } from "../../src/client/lib/search-vocabulary.ts";
import { searchTerms } from "../../src/shared/search.ts";

const prints = (query: string, labels: string[] = []) => isPrintVocabulary(searchTerms(query), tagLabelWords(labels));

describe("isPrintVocabulary", () => {
  it("knows materials, whole and as word starts while typing", () => {
    expect(prints("PETG")).toBe(true);
    expect(prints("pla")).toBe(true);
    expect(prints("pet")).toBe(true);
    expect(prints("PLA-CF")).toBe(true);
  });
  it("knows setting words and their starts", () => {
    expect(prints("infill")).toBe(true);
    expect(prints("warp", ["Warping"])).toBe(true);
    expect(prints("string", ["Stringing"])).toBe(true);
  });
  it("knows the words of a tag label, a person's own included", () => {
    expect(prints("adhesion", ["Bed adhesion"])).toBe(true);
    expect(prints("glossy", ["Glossy top"])).toBe(true);
  });
  it("reads any other word as a name, and a very short start as nothing", () => {
    expect(prints("scraper")).toBe(false);
    expect(prints("tugboat")).toBe(false);
    expect(prints("pe")).toBe(false);
  });
});
