import { describe, expect, it } from "vitest";
import { DEFAULT_SLICING, STAND_IN_FILAMENT } from "../../../src/shared/slicing/defaults.ts";
import {
  changedSlicing,
  colourChoices,
  copiesOf,
  copiesWords,
  filamentWords,
  INFILL_PATTERNS,
  layerRange,
  normalizeSlicing,
  PATTERNS,
  QUALITIES,
  qualitiesFor,
  qualityOf,
  qualityWords,
  STRENGTHS,
  SUPPORT_STYLES,
  sameSlicing,
  slicingFor,
  slicingFromRecord,
  slicingLine,
  slicingProblems,
  slicingSummary,
  strengthOf,
  supportWords,
  withNozzle,
} from "../../../src/shared/slicing/settings.ts";

const orange = {
  material: "PLA",
  brand: "Bambu",
  finish: "basic",
  colorHex: "#f2711c",
  colorName: "Orange",
  spoolId: "6b0c8a1e-2f8b-4f5e-9d5a-1c2b3d4e5f60",
};

describe("the slicing settings", () => {
  it("start as OrcaSlicer's 0.20 mm Standard for the X2D: two walls, 15 % crosshatch, no supports, PLA, by OrcaSlicer", () => {
    expect(DEFAULT_SLICING).toEqual({
      layerHeight: 0.2,
      walls: 2,
      infill: 15,
      pattern: "crosshatch",
      supports: "off",
      supportStyle: "tree",
      brim: "auto",
      filaments: [{ material: "PLA" }],
      plate: "Textured PEI Plate",
      nozzle: 0.4,
      scale: 100,
      orientation: null,
      // OrcaSlicer's engine until a print from Spaghetti's own has worked on the X2D (decision 0055).
      slicer: "orca",
    });
    expect(slicingProblems(DEFAULT_SLICING)).toEqual([]);
    expect(qualityOf(DEFAULT_SLICING.layerHeight)?.id).toBe("standard");
    expect(strengthOf(DEFAULT_SLICING)?.id).toBe("standard");
  });

  it("name four layer heights, each with the mm and what it does", () => {
    expect(QUALITIES.map((quality) => [quality.label, quality.layerHeight])).toEqual([
      ["Fine", 0.12],
      ["Standard", 0.2],
      ["Draft", 0.24],
      ["Extra draft", 0.28],
    ]);
    for (const quality of QUALITIES) {
      expect(quality.effect).toMatch(/^[a-z]/);
      expect(slicingProblems({ ...DEFAULT_SLICING, layerHeight: quality.layerHeight })).toEqual([]);
    }
    expect(qualityWords(0.12)).toBe("Fine");
    // The strength has a Standard too: a line says which.
    expect(qualityWords(0.2)).toBe("Standard quality");
    expect(qualityWords(0.16)).toBe("0.16\u00A0mm layers");
    expect(qualityOf(0.16)).toBeNull();
  });

  it("offer strengths, supports, styles and patterns that are all valid settings", () => {
    for (const strength of STRENGTHS) {
      const settings = {
        ...DEFAULT_SLICING,
        walls: strength.walls,
        infill: strength.infill,
        pattern: strength.pattern,
      };
      expect(slicingProblems(settings)).toEqual([]);
      expect(strengthOf(settings)?.id).toBe(strength.id);
    }
    for (const style of SUPPORT_STYLES)
      expect(slicingProblems({ ...DEFAULT_SLICING, supportStyle: style.id })).toEqual([]);
    for (const pattern of PATTERNS) expect(INFILL_PATTERNS).toContain(pattern.id);
    expect(strengthOf({ walls: 3, infill: 20, pattern: "gyroid" })).toBeNull();
  });

  it("keep layer heights within what the nozzle prints", () => {
    expect(layerRange(0.4)).toEqual({ min: 0.08, max: 0.28 });
    expect(layerRange(0.2)).toEqual({ min: 0.04, max: 0.14 });
    expect(layerRange(0.6)).toEqual({ min: 0.12, max: 0.42 });
    expect(slicingProblems({ ...DEFAULT_SLICING, layerHeight: 0.32 })).toEqual([
      "layerHeight is from 0.08 to 0.28 mm for this nozzle.",
    ]);
    expect(slicingProblems({ ...DEFAULT_SLICING, nozzle: 0.6, layerHeight: 0.32 })).toEqual([]);
    expect(normalizeSlicing({ ...DEFAULT_SLICING, layerHeight: 0.5 }).layerHeight).toBe(0.28);
    expect(normalizeSlicing({ ...DEFAULT_SLICING, layerHeight: 0.123456 }).layerHeight).toBe(0.12);
  });

  it("say what is wrong with settings as given, one line each", () => {
    expect(slicingProblems(null)).toEqual(["Slicing settings are an object."]);
    expect(
      slicingProblems({
        ...DEFAULT_SLICING,
        walls: 0,
        infill: 15.5,
        pattern: "spaghetti",
        supports: "sometimes",
        supportStyle: "organic",
        brim: "yes",
        plate: "Glass",
        nozzle: 0.5,
        scale: 0,
        filaments: [],
        colour: "red",
      }),
    ).toEqual([
      "nozzle is one of 0.2, 0.4, 0.6, 0.8 (mm).",
      "walls is a whole number from 1 to 12.",
      "infill is a whole number from 0 to 100.",
      "scale is a whole number from 1 to 1000.",
      expect.stringMatching(/^pattern is one of crosshatch, gyroid/),
      "supports is off, where-needed, everywhere or fins.",
      expect.stringMatching(/^supportStyle is one of tree, tree-slim/),
      "brim is auto, on or off.",
      expect.stringMatching(/^plate is one of Textured PEI Plate/),
      "filaments lists 1 to 16 filaments.",
      "colour isn't a slicing setting.",
    ]);
    expect(slicingProblems({ ...DEFAULT_SLICING, filaments: [{ material: "" }] })).toEqual([
      "Each filament has a material (and a colorHex like #f2754e, if any).",
    ]);
  });

  it("mend what they can't use from the base, so they are always whole", () => {
    expect(normalizeSlicing(undefined)).toEqual(DEFAULT_SLICING);
    expect(normalizeSlicing({ walls: 4.4, infill: 140, supports: "everywhere", junk: 1 })).toEqual({
      ...DEFAULT_SLICING,
      walls: 4,
      infill: 100,
      supports: "everywhere",
    });
    const base = { ...DEFAULT_SLICING, filaments: [orange] };
    expect(normalizeSlicing({ filaments: [{ material: " PETG ", colorHex: "#1D1D1F", junk: 1 }] }, base)).toEqual({
      ...base,
      filaments: [{ material: "PETG", colorHex: "#1d1d1f" }],
    });
    // A filament with no material is dropped; with none left, the base's stay.
    expect(normalizeSlicing({ filaments: [{ colorHex: "#ffffff" }] }, base).filaments).toEqual([orange]);
    expect(normalizeSlicing({ filaments: [{ material: "PLA", colorHex: "white" }] }).filaments).toEqual([
      { material: "PLA" },
    ]);
  });

  it("are the same when they slice the same, and say which settings changed", () => {
    const { spoolId, ...rest } = orange;
    const shuffled = { ...DEFAULT_SLICING, filaments: [{ spoolId, ...rest }] };
    const picked = { ...DEFAULT_SLICING, filaments: [orange] };
    expect(sameSlicing(shuffled, picked)).toBe(true);
    expect(sameSlicing(DEFAULT_SLICING, picked)).toBe(false);
    expect(changedSlicing(DEFAULT_SLICING, { ...picked, layerHeight: 0.12, supports: "where-needed" })).toEqual([
      "layerHeight",
      "supports",
      "filaments",
    ]);
  });
});

describe("saying the settings", () => {
  it("names a filament the way people do: material, finish, colour", () => {
    expect(filamentWords(orange)).toBe("PLA Basic orange");
    expect(filamentWords({ material: "PETG", colorHex: "#1d1d1f", colorName: "Black" })).toBe("PETG black");
    expect(filamentWords({ material: "PLA", finish: "silk" })).toBe("PLA Silk");
    // The stand-in has no colour anyone chose: it isn't named.
    expect(filamentWords(STAND_IN_FILAMENT)).toBe("PLA");
  });

  it("says what a model is sliced with in one line for the settings row", () => {
    expect(slicingSummary({ ...DEFAULT_SLICING, filaments: [orange] })).toEqual([
      "Standard",
      "Everyday strength",
      "No supports",
      "PLA Basic orange",
    ]);
    expect(
      slicingSummary({
        ...DEFAULT_SLICING,
        layerHeight: 0.12,
        walls: 4,
        infill: 25,
        pattern: "gyroid",
        supports: "fins",
        scale: 110,
      }),
    ).toEqual(["Fine", "Strong", "Fins", "PLA", "110%"]);
    expect(slicingSummary({ ...DEFAULT_SLICING, layerHeight: 0.16, walls: 3, infill: 20, pattern: "gyroid" })).toEqual([
      "0.16\u00A0mm layers",
      "3 walls, 20% gyroid",
      "No supports",
      "PLA",
    ]);
  });

  it("puts the card's line together: quality, filament, supports, then what isn't the usual", () => {
    expect(slicingLine(DEFAULT_SLICING)).toEqual(["Standard quality", "PLA"]);
    expect(
      slicingLine({ ...DEFAULT_SLICING, layerHeight: 0.12, filaments: [orange], supports: "where-needed" }),
    ).toEqual(["Fine", "PLA Basic orange", "supports where needed"]);
    expect(
      slicingLine({
        ...DEFAULT_SLICING,
        layerHeight: 0.16,
        walls: 4,
        infill: 25,
        pattern: "gyroid",
        supports: "everywhere",
        scale: 80,
        filaments: [orange, { material: "PETG" }],
      }),
    ).toEqual(["0.16\u00A0mm layers", "PLA Basic orange", "+1 more", "supports everywhere", "Strong", "80%"]);
    expect(slicingLine({ ...DEFAULT_SLICING, walls: 3, infill: 20, pattern: "gyroid" })).toEqual([
      "Standard quality",
      "PLA",
      "3 walls, 20% gyroid",
    ]);
    expect(supportWords({ supports: "everywhere", supportStyle: "tree-slim" }, true)).toBe(
      "slim tree supports everywhere",
    );
    expect(supportWords({ supports: "off", supportStyle: "tree" }, true)).toBe("");
  });
});

describe("older slices and one-tap asks", () => {
  it("read a slice made before the settings: its layer height, supports, materials, plate and size", () => {
    expect(slicingFromRecord({ layerHeight: 0.2, supports: false, materials: ["PLA"], scale: 100 })).toEqual(
      DEFAULT_SLICING,
    );
    // "Slice with supports" was Orca's tree supports under every steep overhang.
    expect(
      slicingFromRecord({
        layerHeight: 0.16,
        supports: true,
        materials: ["PLA", "PETG"],
        bedType: "Cool Plate",
        scale: 78,
      }),
    ).toEqual({
      ...DEFAULT_SLICING,
      layerHeight: 0.16,
      supports: "everywhere",
      filaments: [{ material: "PLA" }, { material: "PETG" }],
      plate: "Cool Plate",
      scale: 78,
    });
  });

  it("fill what wasn't chosen from the defaults", () => {
    expect(slicingFor({ scale: 80 })).toEqual({ ...DEFAULT_SLICING, scale: 80 });
    expect(slicingFor({ supports: "where-needed" }, { ...DEFAULT_SLICING, layerHeight: 0.12 })).toEqual({
      ...DEFAULT_SLICING,
      layerHeight: 0.12,
      supports: "where-needed",
    });
  });
});

describe("a model's orientation", () => {
  it("is null as designed, and a unit direction otherwise", () => {
    expect(DEFAULT_SLICING.orientation).toBeNull();
    expect(slicingFor({ orientation: [0, 0, 2] }).orientation).toEqual([0, 0, 1]);
    expect(slicingFor({ orientation: [3, 0, 4] }).orientation).toEqual([0.6, 0, 0.8]);
    // Straight down is how a file lies already.
    expect(slicingFor({ orientation: [0, 0, -5] }).orientation).toBeNull();
  });

  it("mends what isn't a direction, and keeps the base's", () => {
    const turned = slicingFor({ orientation: [1, 0, 0] });
    expect(normalizeSlicing({ orientation: "side" }, turned).orientation).toEqual([1, 0, 0]);
    expect(normalizeSlicing({ orientation: [0, 0, 0] }, turned).orientation).toEqual([1, 0, 0]);
    expect(normalizeSlicing({ orientation: null }, turned).orientation).toBeNull();
    expect(normalizeSlicing({}, turned).orientation).toEqual([1, 0, 0]);
  });

  it("is checked, said on the card's line, and counted as a change", () => {
    expect(slicingProblems({ ...DEFAULT_SLICING, orientation: [1, 2] })).toEqual([
      "orientation is null, or [x, y, z]: the direction in the model that points down.",
    ]);
    expect(slicingProblems({ ...DEFAULT_SLICING, orientation: [1, 0, 0] })).toEqual([]);
    expect(slicingLine(slicingFor({ orientation: [1, 0, 0] }))).toContain("on its side");
    expect(slicingLine(slicingFor({ orientation: [0, 0, 1] }))).toContain("upside down");
    expect(slicingLine(DEFAULT_SLICING).join(" ")).not.toMatch(/side|upside/);
    expect(changedSlicing(DEFAULT_SLICING, slicingFor({ orientation: [1, 0, 0] }))).toEqual(["orientation"]);
  });
});

describe("fins", () => {
  it("are a way to place supports, said as fins", () => {
    const fins = slicingFor({ supports: "fins" });
    expect(fins.supports).toBe("fins");
    expect(slicingProblems(fins)).toEqual([]);
    expect(slicingLine(fins)).toContain("fins");
    expect(supportWords(fins, true)).toBe("fins");
    expect(changedSlicing(DEFAULT_SLICING, fins)).toEqual(["supports"]);
    expect(slicingProblems({ ...DEFAULT_SLICING, supports: "wings" })).toEqual([
      "supports is off, where-needed, everywhere or fins.",
    ]);
  });
});

describe("each nozzle's qualities", () => {
  it("are Bambu's own processes where it has them, the rest up to the tallest layer the nozzle prints", () => {
    const heights = (nozzle: number) => qualitiesFor(nozzle).map((quality) => quality.layerHeight);
    expect(heights(0.2)).toEqual([0.08, 0.1, 0.12, 0.14]);
    expect(heights(0.4)).toEqual([0.12, 0.2, 0.24, 0.28]);
    expect(heights(0.6)).toEqual([0.18, 0.3, 0.36, 0.42]);
    expect(heights(0.8)).toEqual([0.24, 0.4, 0.48, 0.56]);
    for (const nozzle of [0.2, 0.4, 0.6, 0.8]) {
      const range = layerRange(nozzle);
      for (const quality of qualitiesFor(nozzle)) {
        expect(quality.layerHeight).toBeGreaterThanOrEqual(range.min);
        expect(quality.layerHeight).toBeLessThanOrEqual(range.max);
      }
    }
  });

  it("name a height on its own nozzle", () => {
    expect(qualityOf(0.1, 0.2)?.id).toBe("standard");
    expect(qualityOf(0.2, 0.2)).toBeNull();
    expect(qualityOf(0.12, 0.2)?.id).toBe("draft");
    expect(qualityOf(0.12)?.id).toBe("fine");
    expect(qualityWords(0.1, 0.2)).toBe("Standard quality");
    expect(qualityWords(0.08, 0.2)).toBe("Fine");
  });
});

describe("another nozzle", () => {
  it("keeps the layer height's name: a model set to 0.20 mm, Standard, is sliced at 0.10 mm for the 0.2 mm nozzle", () => {
    const standard = { ...DEFAULT_SLICING, layerHeight: 0.2 };
    expect(withNozzle(standard, 0.2)).toEqual({ ...standard, nozzle: 0.2, layerHeight: 0.1 });
    expect(withNozzle({ ...DEFAULT_SLICING, layerHeight: 0.12 }, 0.2).layerHeight).toBe(0.08);
    expect(withNozzle({ ...DEFAULT_SLICING, layerHeight: 0.28 }, 0.2).layerHeight).toBe(0.14);
    expect(withNozzle({ ...DEFAULT_SLICING, layerHeight: 0.24 }, 0.6).layerHeight).toBe(0.36);
    // And back again.
    expect(withNozzle(withNozzle(standard, 0.2), 0.4)).toEqual(standard);
    // Valid for the new nozzle, as the API checks it.
    expect(slicingProblems(withNozzle(standard, 0.2))).toEqual([]);
    expect(slicingProblems({ ...standard, nozzle: 0.2 })).not.toEqual([]);
  });

  it("keeps a height without a name in proportion, within what the nozzle prints", () => {
    expect(withNozzle({ ...DEFAULT_SLICING, layerHeight: 0.16 }, 0.2).layerHeight).toBe(0.08);
    expect(withNozzle({ ...DEFAULT_SLICING, layerHeight: 0.16 }, 0.8).layerHeight).toBe(0.32);
    expect(withNozzle({ ...DEFAULT_SLICING, nozzle: 0.8, layerHeight: 0.17 }, 0.2).layerHeight).toBe(0.04);
  });

  it("changes nothing for the same nozzle or one the X2D doesn't take", () => {
    expect(withNozzle(DEFAULT_SLICING, 0.4)).toBe(DEFAULT_SLICING);
    expect(withNozzle(DEFAULT_SLICING, 0.5)).toBe(DEFAULT_SLICING);
  });

  it("is named on the card's row and line, unless it is the 0.4 mm", () => {
    const fine = withNozzle({ ...DEFAULT_SLICING, layerHeight: 0.12 }, 0.2);
    expect(slicingSummary(fine)).toEqual(["Fine", "Everyday strength", "No supports", "0.2\u00A0mm nozzle", "PLA"]);
    expect(slicingLine(fine).slice(0, 2)).toEqual(["Fine", "0.2\u00A0mm nozzle"]);
    expect(slicingSummary(DEFAULT_SLICING).join(" ")).not.toMatch(/nozzle/);
  });
});

describe("a model's own nozzle size (decision 0057)", () => {
  it("is kept by normalizing and by a change, and is no setting that slices differently", () => {
    const picked = { ...withNozzle(DEFAULT_SLICING, 0.2), nozzlePicked: true };
    expect(normalizeSlicing(picked).nozzlePicked).toBe(true);
    expect(slicingFor({ supports: "everywhere" }, picked).nozzlePicked).toBe(true);
    expect(normalizeSlicing({ ...picked, nozzlePicked: false }).nozzlePicked).toBeUndefined();
    expect(slicingProblems(picked)).toEqual([]);
    expect(slicingProblems({ ...picked, nozzlePicked: "yes" })).toEqual(["nozzlePicked is true or false."]);
    expect(sameSlicing(picked, withNozzle(DEFAULT_SLICING, 0.2))).toBe(true);
  });
});

describe("the plate of a project (modelPlate)", () => {
  it("is kept when it is a plate number, and left out otherwise", () => {
    expect(normalizeSlicing({ ...DEFAULT_SLICING, modelPlate: 3 }).modelPlate).toBe(3);
    for (const bad of [0, -1, 100, 2.5, "2", null]) {
      expect(normalizeSlicing({ ...DEFAULT_SLICING, modelPlate: bad }).modelPlate).toBeUndefined();
      expect(slicingProblems({ ...DEFAULT_SLICING, modelPlate: bad })).toHaveLength(1);
    }
    expect(slicingProblems({ ...DEFAULT_SLICING, modelPlate: 2 })).toEqual([]);
  });

  it("slices the same as the first plate when absent, and differently for another", () => {
    expect(sameSlicing(DEFAULT_SLICING, { ...DEFAULT_SLICING, modelPlate: 1 })).toBe(true);
    expect(changedSlicing(DEFAULT_SLICING, { ...DEFAULT_SLICING, modelPlate: 2 })).toEqual(["modelPlate"]);
  });

  it("starts the card's summary with the plate chosen", () => {
    expect(slicingSummary({ ...DEFAULT_SLICING, modelPlate: 3 })[0]).toBe("Plate 3");
    expect(slicingSummary(DEFAULT_SLICING)[0]).not.toMatch(/^Plate/);
  });
});

describe("a model's colour choices", () => {
  const filament = { material: "PLA", spoolId: "spool-1" };

  it("are kept for a model colour by its #rrggbb and for a project's filament by its number", () => {
    const kept = colourChoices([
      { from: "#D2281E", filament },
      { from: "f2", filament },
      { from: "F12", filament },
    ]);
    expect(kept.map((choice) => choice.from)).toEqual(["#d2281e", "f2", "f12"]);
    expect(normalizeSlicing({ ...DEFAULT_SLICING, colours: [{ from: "f1", filament }] }).colours).toEqual([
      { from: "f1", filament },
    ]);
  });

  it("leave out what is neither, a repeat, or a filament without a material", () => {
    expect(
      colourChoices([
        { from: "red", filament },
        { from: "f", filament },
        { from: "f100", filament },
        { from: "f3", filament },
        { from: "f3", filament },
        { from: "f4", filament: {} },
      ]).map((choice) => choice.from),
    ).toEqual(["f3"]);
  });

  it("are checked as the settings are, a number as good as a colour", () => {
    expect(slicingProblems({ ...DEFAULT_SLICING, colours: [{ from: "f2", filament }] })).toEqual([]);
    expect(slicingProblems({ ...DEFAULT_SLICING, colours: [{ from: "filament 2", filament }] })).toHaveLength(1);
  });

  it("count as a change of settings, in any order", () => {
    const a = {
      ...DEFAULT_SLICING,
      colours: [
        { from: "f2", filament },
        { from: "f1", filament },
      ],
    };
    const b = {
      ...DEFAULT_SLICING,
      colours: [
        { from: "f1", filament },
        { from: "f2", filament },
      ],
    };
    expect(sameSlicing(a, b)).toBe(true);
    expect(changedSlicing(DEFAULT_SLICING, a)).toEqual(["colours"]);
  });
});

describe("copies", () => {
  it("are 2 to 99, or fit; anything else is one copy", () => {
    expect(copiesOf(2)).toBe(2);
    expect(copiesOf(99)).toBe(99);
    expect(copiesOf("fit")).toBe("fit");
    for (const bad of [1, 0, 100, 2.5, "3", null, undefined]) expect(copiesOf(bad)).toBeUndefined();
  });

  it("are kept by normalize, checked by slicingProblems and seen as a change", () => {
    expect(normalizeSlicing({ copies: 12 }).copies).toBe(12);
    expect(normalizeSlicing({ copies: "fit" }).copies).toBe("fit");
    expect("copies" in normalizeSlicing({ copies: 1 })).toBe(false);
    expect(slicingProblems({ ...DEFAULT_SLICING, copies: 100 })).toHaveLength(1);
    expect(slicingProblems({ ...DEFAULT_SLICING, copies: 12 })).toEqual([]);
    const twelve = { ...DEFAULT_SLICING, copies: 12 };
    expect(changedSlicing(DEFAULT_SLICING, twelve)).toEqual(["copies"]);
    expect(sameSlicing(DEFAULT_SLICING, { ...DEFAULT_SLICING, copies: 1 } as never)).toBe(true);
  });

  it("are said as × 12, or as many as fit", () => {
    expect(copiesWords({})).toBe("");
    expect(copiesWords({ copies: 12 })).toBe("× 12");
    expect(copiesWords({ copies: "fit" })).toBe("as many as fit");
    expect(copiesWords({ copies: "fit" }, 20)).toBe("× 20, as many as fit");
    expect(slicingSummary({ ...DEFAULT_SLICING, copies: 4 })).toContain("× 4");
  });
});
