/**
 * Vite plugin: Phosphor's icon files carry all six weights of each icon (thin, light, regular, bold, fill, duotone), and a
 * bundler can't drop the ones nobody asks for. It leaves out
 *
 * - thin and duotone everywhere: the app draws regular, light, bold and fill only (scripts/check-design.ts fails the
 *   others), about a third of every icon, 10 kB gzip of the first load;
 * - for each icon, the weights its uses never ask for. The icons are re-exported under app names by
 *   components/ui/icons.tsx; the plugin reads every `<WorkedIcon …>` in src/ and keeps the weights it finds (regular, the
 *   default, always). An icon that is used any other way (passed as a prop, put in a table, given `weight={x}` or a
 *   spread) keeps all four, so a use it can't read is never left drawing nothing.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Plugin } from "vite";

const unused = new Set(["thin", "duotone"]);
const WEIGHTS = ["light", "regular", "bold", "fill"];
const entry = /\n {2}\[\n {4}"(\w+)",\n[\s\S]*?\n {2}\],?(?=\n {2}\[|\n\]\))/g;

function sourceFiles(dir: string, found: string[] = []): string[] {
  for (const item of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, item.name);
    if (item.isDirectory()) sourceFiles(path, found);
    else if (/\.tsx?$/.test(item.name)) found.push(path);
  }
  return found;
}

/** The text of the JSX tag that opens at `start` (after `<Name`), to its closing `>`: braces and quotes balanced. */
function tagAttributes(code: string, start: number): string {
  let depth = 0;
  let quote = "";
  for (let at = start; at < code.length; at++) {
    const char = code[at];
    if (quote) {
      if (char === quote && code[at - 1] !== "\\") quote = "";
    } else if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "{") depth++;
    else if (char === "}") depth--;
    else if (char === ">" && depth === 0 && code[at - 1] !== "=") return code.slice(start, at);
  }
  return code.slice(start);
}

/**
 * Which weights each Phosphor icon is asked for: icon name → set of weights, or "all" where a use can't be read.
 * `source` is the files' text, `exported` the icons.tsx re-exports (`SealCheck as WorkedIcon`).
 */
export function iconWeightsUsed(exported: string, files: Map<string, string>): Map<string, Set<string> | "all"> {
  const names = new Map<string, string>();
  for (const [, icon = "", alias = ""] of exported.matchAll(/^\s+(\w+) as (\w+),$/gm)) names.set(alias, icon);
  const used = new Map<string, Set<string> | "all">();
  const ask = (icon: string, weights: string[] | "all") => {
    const now = used.get(icon);
    if (now === "all") return;
    if (weights === "all") used.set(icon, "all");
    else used.set(icon, new Set([...(now ?? []), ...weights]));
  };
  for (const icon of names.values()) used.set(icon, new Set(["regular"]));
  const weightOf = (attributes: string) =>
    attributes.match(/\bweight=(?:"(\w+)"|\{\s*"(\w+)"\s*\}|\{[^{}?]*\?\s*"(\w+)"\s*:\s*"(\w+)"\s*\})/);
  const inTag = (attributes: string): string[] | "all" => {
    const weight = weightOf(attributes);
    if (attributes.includes("...") || (/\bweight=/.test(attributes) && !weight)) return "all";
    return weight ? weight.slice(1).filter((one): one is string => Boolean(one)) : [];
  };
  // Icons passed around as values (`icon={PlusIcon}`) are drawn by components of their own, `<IconComponent weight="bold">`:
  // whatever weights those ask for, any such icon may be drawn in.
  const passedOn = new Set<string>(["regular"]);
  let passedAll = false;
  const valueIcons = new Set<string>();
  for (const [file, source] of files) {
    if (file.endsWith("components/ui/icons.tsx")) continue;
    // `import { WorkedIcon } from …` and `export { … } from …` name an icon without using it.
    const code = source.replace(/^(?:import|export)\b[^;]*?\bfrom\s*["'][^"']+["'];?/gm, "");
    for (const tag of code.matchAll(/<([A-Z][\w.]*)(?=[\s/>])/g)) {
      if (names.has(tag[1] ?? "")) continue;
      const attributes = tagAttributes(code, tag.index + tag[0].length);
      if (!/\bweight=/.test(attributes)) continue;
      const weights = inTag(attributes);
      if (weights === "all") passedAll = true;
      else for (const weight of weights) passedOn.add(weight);
    }
    for (const [alias, icon] of names) {
      for (const hit of code.matchAll(new RegExp(`\\b${alias}\\b`, "g"))) {
        const at = hit.index;
        if (code.slice(at - 2, at) === "</") continue;
        if (code[at - 1] !== "<") {
          // The sections' own icons are drawn only by the sidebar and the tab bar (regular, fill when current) and the
          // palette (regular): their own list says so rather than asking for whatever other components draw.
          if (file.endsWith("components/shell/sections.ts")) ask(icon, ["fill"]);
          else valueIcons.add(icon);
          continue;
        }
        ask(icon, inTag(tagAttributes(code, at + alias.length)));
      }
    }
  }
  for (const icon of valueIcons) ask(icon, passedAll ? "all" : [...passedOn]);
  return used;
}

export function phosphorWeights(): Plugin {
  let kept = new Map<string, Set<string> | "all">();
  return {
    name: "spaghetti:phosphor-weights",
    apply: "build",
    enforce: "pre",
    buildStart() {
      const files = new Map<string, string>();
      for (const file of sourceFiles("src")) files.set(file, readFileSync(file, "utf8"));
      const exported = files.get(join("src", "client", "components", "ui", "icons.tsx")) ?? "";
      kept = iconWeightsUsed(exported, files);
    },
    transform(code, id) {
      const icon = id.match(/@phosphor-icons\/react\/dist\/defs\/([^/]+)\.es\.js$/)?.[1];
      if (!icon) return null;
      const asked = kept.get(icon);
      // An icon the app doesn't re-export (a Phosphor internal) keeps its four weights.
      const drop = new Set(unused);
      if (asked && asked !== "all") for (const weight of WEIGHTS) if (!asked.has(weight)) drop.add(weight);
      let dropped = 0;
      const next = code.replace(entry, (whole, weight: string) => {
        if (!drop.has(weight)) return whole;
        dropped += 1;
        return "";
      });
      if (!dropped) return null;
      // The entry's own comma goes with it; a comma left before the closing bracket is harmless in an array literal.
      return { code: next, map: null };
    },
  };
}
