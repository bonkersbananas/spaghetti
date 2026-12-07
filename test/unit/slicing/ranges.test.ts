import { describe, expect, it } from "vitest";
import { sliceSetup } from "../../../src/shared/slicing/configs.ts";
import { optionDefsOf, withinRanges } from "../../../src/shared/slicing/ranges.ts";
import { presets } from "./presets.ts";

// What the engine's catalogue says of the keys Bambu Studio writes -1 into (its "not set"); the rest as Orca has them.
const defs = optionDefsOf({
  options: {
    raft_first_layer_expansion: { type: "float", min: 0 },
    tree_support_wall_count: { type: "int", min: 0, max: 2 },
    ironing_fan_speed: { type: "ints", min: -1, max: 100 },
    temp_per_filament: { type: "ints", min: 0, max: 300 },
    sparse_infill_density: { type: "percent", min: 0, max: 100 },
    bridge_line_width: { type: "floatOrPercent", min: 0, max: 100 },
  },
});

describe("withinRanges", () => {
  it("replaces a value Orca refuses by the preset's, and leaves the others and the config itself alone", () => {
    const base = { raft_first_layer_expansion: "2", tree_support_wall_count: "1", layer_height: "0.2" };
    const config = { raft_first_layer_expansion: "-1", tree_support_wall_count: "2", layer_height: "0.28" };
    const out = withinRanges(config, base, defs);
    expect(out).toEqual({ raft_first_layer_expansion: "2", tree_support_wall_count: "2", layer_height: "0.28" });
    expect(config.raft_first_layer_expansion).toBe("-1");
    expect(withinRanges(out, base, defs)).toBe(out);
  });

  it("takes a list value by value, from the same place of the preset's list", () => {
    const out = withinRanges(
      { temp_per_filament: ["200", "-1", "999"] },
      { temp_per_filament: ["210", "220", "230"] },
      defs,
    );
    expect(out.temp_per_filament).toEqual(["200", "220", "230"]);
    expect(withinRanges({ ironing_fan_speed: ["-1", "-1"] }, {}, defs).ironing_fan_speed).toEqual(["-1", "-1"]);
  });

  it("drops a key the preset has no value for, and skips percents of a length and keys it doesn't know", () => {
    expect(withinRanges({ raft_first_layer_expansion: "-1" }, {}, defs)).toEqual({});
    const same = { bridge_line_width: "-5%", unknown_key: "-1", sparse_infill_density: "15%" };
    expect(withinRanges(same, {}, defs)).toBe(same);
    expect(withinRanges({ sparse_infill_density: "150%" }, { sparse_infill_density: "15%" }, defs)).toEqual({
      sparse_infill_density: "15%",
    });
  });

  it("is a no-op without a catalogue", () => {
    const config = { raft_first_layer_expansion: "-1" };
    expect(withinRanges(config, {}, optionDefsOf(null))).toBe(config);
  });
});

describe("a Bambu Studio project with -1 for raft_first_layer_expansion", () => {
  it("keeps the project's value in the setup (the sliced file) and falls back to the preset's for the engine", () => {
    const name = "0.20mm Standard @BBL X2D";
    const withRaft = {
      ...presets,
      process: { ...presets.process, [name]: { ...presets.process[name], raft_first_layer_expansion: "2" } },
    };
    const settings = {
      raft_first_layer_expansion: "-1",
      printer_model: "Bambu Lab X2D",
      nozzle_diameter: ["0.4", "0.4"],
    };
    const setup = sliceSetup(withRaft, { project: { settings } });
    expect(setup.settings.project).toBe("own");
    expect(setup.process.raft_first_layer_expansion).toBe("-1");
    expect(withinRanges(setup.process, setup.processBase, defs).raft_first_layer_expansion).toBe("2");
  });
});
