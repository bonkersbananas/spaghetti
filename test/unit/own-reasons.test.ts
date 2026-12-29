import { describe, expect, it } from "vitest";
import { readFilters } from "../../src/client/lib/filters.ts";
import {
  BUILT_IN_TAGS,
  FAILURE_TAGS,
  slugify,
  TAG_LABEL_MAX,
  TAG_SLUG_MAX,
  tagLabel,
} from "../../src/shared/attempts.ts";
import { builtInTag, MAX_OFFERS, tagOffers } from "../../src/shared/tag-offers.ts";

const long = "The corner nearest the door lifted a little after the first hour of";

describe("reasons in someone's own words", () => {
  it("keeps two long reasons that begin alike two reasons", () => {
    const [a, b] = [`${long} printing`, `${long} cooling`];
    expect(a.length).toBeLessThanOrEqual(TAG_LABEL_MAX);
    expect(slugify(a)).not.toBe(slugify(b));
    expect(slugify("x".repeat(200))).toHaveLength(TAG_SLUG_MAX);
  });

  it("keeps a long reason's filter in a link", () => {
    const tag = "x".repeat(TAG_SLUG_MAX);
    expect(readFilters({ tag }).tag).toBe(tag);
  });

  it("leaves the slugs of short words as they were", () => {
    expect(slugify("Nozzle hit the part!")).toBe("nozzle-hit-the-part");
    expect(slugify("Små hål på toppen")).toBe("sma-hal-pa-toppen");
  });

  it("has the surface in words whose slugs unite with reasons written before", () => {
    for (const slug of ["surface-holes", "top-layer-scruffy", "bottom-layer-scruffy", "brittle"])
      expect(FAILURE_TAGS.some((tag) => tag.slug === slug)).toBe(true);
    expect(tagLabel("failure", "surface-holes", [{ slug: "surface-holes", label: "surface holes" }])).toBe(
      "Surface holes",
    );
  });

  it("knows a built-in tag by its slug or its label typed out", () => {
    expect(builtInTag("failure", slugify("Scruffy top layer"))?.slug).toBe("top-layer-scruffy");
    expect(builtInTag("failure", "top-layer-scruffy")?.label).toBe("Scruffy top layer");
    expect(builtInTag("failure", "the-lid-stuck")).toBeUndefined();
  });
});

describe("reasons offered while typing", () => {
  const options = [...BUILT_IN_TAGS.failure, { slug: "top-layer-not-smooth", label: "top layer not smooth" }];
  const offered = (typed: string) => tagOffers(options, typed).map((tag) => tag.slug);

  it("matches a word in the middle, in any case", () => {
    expect(offered("HOLES")).toEqual(["surface-holes"]);
    expect(offered("layer")).toContain("top-layer-scruffy");
    expect(offered("layer").length).toBeLessThanOrEqual(MAX_OFFERS);
  });

  it("finds the same trouble said in a sentence", () => {
    expect(offered("the top layer was not smooth at all")[0]).toBe("top-layer-not-smooth");
    expect(offered("bit of stringing again")).toContain("stringing");
  });

  it("offers nothing for one letter, small words or words nobody used", () => {
    expect(offered("a")).toEqual([]);
    expect(offered("it is the")).toEqual([]);
    expect(offered("glitter everywhere")).toEqual([]);
  });
});
