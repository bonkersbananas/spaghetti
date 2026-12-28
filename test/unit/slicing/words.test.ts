import { describe, expect, it } from "vitest";
import { DEFAULT_SLICING } from "../../../src/shared/slicing/defaults.ts";
import { presetRecord } from "../../../src/shared/slicing/orca.ts";
import type { FileSlice } from "../../../src/shared/slicing/types.ts";
import {
  finishesOnComputer,
  layersDetail,
  materialsText,
  nozzleSentence,
  printerName,
  problemDetail,
  problemSentence,
  sliceSummary,
  slicingDetail,
  standInSentence,
  worthRetrying,
} from "../../../src/shared/slicing/words.ts";

const settings = { ...presetRecord(DEFAULT_SLICING), scale: 100, engine: "1", orca: "2.5.0-dev" };
const failed = (extra: Partial<FileSlice>): FileSlice => ({ status: "failed", settings, at: 0, ...extra });

describe("what a model's card says", () => {
  it("says how it was sliced in a few words", () => {
    expect(sliceSummary(settings)).toEqual(["PLA", "0.2\u00A0mm layers"]);
    expect(sliceSummary({ ...settings, supports: true, scale: 80, layerHeight: 0.16 })).toEqual([
      "PLA",
      "0.16\u00A0mm layers",
      "supports",
      "80%",
    ]);
    expect(materialsText(["PLA", "PLA", "PLA"])).toBe("PLA ×3");
    expect(materialsText(["PLA", "PETG", "PLA"])).toBe("PLA + PETG");
    expect(printerName("Bambu Lab X2D 0.4 nozzle")).toBe("X2D");
  });

  it("says the layers in the details with the preset's word, only when the preset is for that height", () => {
    expect(layersDetail(settings)).toBe("0.20\u00A0mm (Standard)");
    expect(layersDetail({ process: "0.16mm Optimal @BBL X2D", layerHeight: 0.16 })).toBe("0.16\u00A0mm (Optimal)");
    expect(layersDetail({ process: "0.08mm Extra Fine @BBL X2D", layerHeight: 0.08 })).toBe(
      "0.08\u00A0mm (Extra Fine)",
    );
    // A project from another printer keeps its own layer height under the default preset.
    expect(layersDetail({ process: "0.20mm Standard @BBL X2D", layerHeight: 0.12 })).toBe("0.12\u00A0mm");
    expect(layersDetail({ process: "My process", layerHeight: 0.2 })).toBe("0.20\u00A0mm");
  });

  it("says why it couldn't be sliced, in one short sentence", () => {
    expect(problemSentence(failed({ problem: "too-big", dimensions: [312, 80, 40], volume: [256, 256, 261] }))).toBe(
      "Too big for the plate: 312\u00A0mm wide, the X2D takes 256.",
    );
    expect(problemSentence(failed({ problem: "too-big", dimensions: [80, 300, 40], volume: [256, 256, 261] }))).toBe(
      "Too big for the plate: 300\u00A0mm deep, the X2D takes 256.",
    );
    expect(problemSentence(failed({ problem: "too-tall", dimensions: [20, 20, 380], volume: [256, 256, 261] }))).toBe(
      "Too tall for the X2D: 380\u00A0mm high, it prints 261.",
    );
    expect(problemSentence(failed({ problem: "no-model" }))).toBe("This file has no model in it.");
    expect(problemSentence(failed({ problem: "memory", device: "phone" }), { phone: true })).toBe(
      "Slicing ran out of memory on this phone. It will finish on a laptop or desktop.",
    );
    expect(
      problemSentence(failed({ problem: "orca", message: "Nothing to be sliced, either the print is empty." })),
    ).toBe("OrcaSlicer couldn't slice it: Nothing to be sliced, either the print is empty.");
    expect(problemSentence(failed({ problem: "orca" }))).toBe("OrcaSlicer couldn't slice it.");
  });

  it("puts a refused setting plainly and keeps the engine's own words apart", () => {
    const refused = failed({
      problem: "orca",
      message: "Invalid setting values: key: raft_first_layer_expansion -1 not in range [0, 3.40282e+38]",
    });
    expect(problemSentence(refused)).toBe("The slicer refused a setting that came with this file.");
    // The minus sign stays with its number (a no-break space), so a line never starts with "-1" like a list dash.
    expect(problemDetail(refused)).toBe(
      "Invalid setting values: key: raft_first_layer_expansion\u00A0-1 not in range [0, 3.40282e+38]",
    );
    // Words that are already plain have no detail.
    expect(
      problemDetail(failed({ problem: "orca", message: "Nothing to be sliced, either the print is empty." })),
    ).toBe(null);
    expect(problemDetail(failed({ problem: "too-big" }))).toBe(null);
  });

  it("knows when trying again could help, and when a computer should finish what a phone couldn't", () => {
    expect(worthRetrying(failed({ problem: "engine" }))).toBe(true);
    expect(worthRetrying(failed({ problem: "too-big" }))).toBe(false);
    const refused = "Invalid setting values: raft_first_layer_expansion: -1 not in range [0, 3.40282e+38].";
    expect(worthRetrying(failed({ problem: "orca", message: refused }))).toBe(true);
    expect(worthRetrying(failed({ problem: "orca", message: "Something else broke" }))).toBe(false);
    expect(finishesOnComputer(failed({ problem: "memory", device: "phone" }))).toBe(true);
    expect(finishesOnComputer(failed({ problem: "memory", device: "computer" }))).toBe(false);
    expect(finishesOnComputer(null)).toBe(false);
  });
});

describe("a filament the nozzle has no preset for", () => {
  it("says what it was sliced as, in the sheet's words and the story's", () => {
    const petgCf = { ...DEFAULT_SLICING, nozzle: 0.2, layerHeight: 0.1, filaments: [{ material: "PETG-CF" }] };
    expect(standInSentence(petgCf)).toBe("No 0.2\u00A0mm preset for PETG-CF: sliced as PETG.");
    expect(slicingDetail(petgCf)).toContain("0.2\u00A0mm nozzle (PETG-CF sliced as PETG, which has a preset for it)");
    expect(slicingDetail(petgCf)).toMatch(/^Standard \(0\.10\u00A0mm layers\)/);
    expect(standInSentence({ ...petgCf, nozzle: 0.4 })).toBeNull();
    expect(standInSentence({ ...petgCf, filaments: [{ material: "PLA" }] })).toBeNull();
  });
});

describe("a slice for another nozzle size than the main one", () => {
  it("says so plainly, since the main nozzle prints every slice", () => {
    expect(nozzleSentence({ nozzle: 0.6 }, 0.4)).toBe(
      "Sliced for a 0.6\u00A0mm nozzle; the main nozzle has the 0.4\u00A0mm. Fit the 0.6\u00A0mm first.",
    );
    expect(nozzleSentence({ nozzle: 0.4 }, 0.4)).toBeNull();
  });
});
