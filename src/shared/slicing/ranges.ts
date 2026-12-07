/**
 * The ranges OrcaSlicer holds its numeric settings to. The engine refuses a whole slice for one value outside its
 * option's range ("Invalid setting values: raft_first_layer_expansion: -1 not in range [0, …]"), and Bambu Studio
 * writes -1 as "not set" into some keys whose range in Orca starts at 0 (raft_first_layer_expansion,
 * tree_support_wall_count), so a project's own value is checked against the engine's own catalogue before it is
 * handed over, and a value Orca would refuse is replaced by the one of the preset the slice starts from.
 */
import type { Config, ConfigValue } from "./gcode3mf.ts";

/** One option of the engine's settings catalogue (`settings.catalogue`'s `options`), as far as ranges go. */
export interface OptionDef {
  type?: string;
  min?: number;
  max?: number;
}

/** The catalogue's options by key. */
export type OptionDefs = Record<string, OptionDef>;

/** The types whose values are plain numbers (or percents) the engine checks against `min` and `max`. */
const NUMERIC = new Set(["float", "floats", "int", "ints", "percent", "percents"]);

/** A value as the engine checks it: a number (a "%" dropped), or null for text, "nil" and the like. */
function numberOf(value: string): number | null {
  const n = Number(value.trim().replace(/%$/, ""));
  return value.trim() !== "" && Number.isFinite(n) ? n : null;
}

const outside = (def: OptionDef, value: string) => {
  const n = numberOf(value);
  return n !== null && ((def.min !== undefined && n < def.min) || (def.max !== undefined && n > def.max));
};

/**
 * A config with each value Orca would refuse as out of range replaced by the same place of `base` (the preset's),
 * and the key left out when `base` has nothing there. A list is taken value by value (per filament, per extruder).
 * Keys the catalogue doesn't know, and values that aren't plain numbers, are left as they are.
 */
export function withinRanges(config: Config, base: Config, defs: OptionDefs): Config {
  let out: Config | undefined;
  for (const [key, value] of Object.entries(config)) {
    const def = defs[key];
    if (!def?.type || !NUMERIC.has(def.type) || (def.min === undefined && def.max === undefined)) continue;
    const values: string[] = Array.isArray(value) ? value : [value];
    if (!values.some((item) => outside(def, item))) continue;
    out ??= { ...config };
    const given = base[key];
    const fixed: (string | undefined)[] = values.map((item, index) => {
      if (!outside(def, item)) return item;
      const preset = Array.isArray(given) ? (given[index] ?? given[0]) : given;
      return preset !== undefined && !outside(def, preset) ? preset : undefined;
    });
    if (fixed.some((item) => item === undefined)) delete out[key];
    else out[key] = (Array.isArray(value) ? fixed : fixed[0]) as ConfigValue;
  }
  return out ?? config;
}

/** The engine's `settings.catalogue` answer as the option definitions it holds; none when it isn't what is expected. */
export function optionDefsOf(catalogue: unknown): OptionDefs {
  const options = (catalogue as { options?: unknown } | null)?.options;
  return options && typeof options === "object" && !Array.isArray(options) ? (options as OptionDefs) : {};
}
