import { describe, expect, it } from "vitest";
import { type ChunkGraph, loadedWith } from "../../scripts/vite-preload.ts";

const chunk = (imports: string[] = [], dynamicImports: string[] = [], isEntry = false) => ({
  isEntry,
  imports,
  dynamicImports,
});

describe("loadedWith", () => {
  const graph: ChunkGraph = {
    entry: chunk(["react"], ["shell", "sign-in"], true),
    react: chunk(),
    shell: chunk(["react", "button"], ["sheet"]),
    "sign-in": chunk(["react", "field"], ["sheet"]),
    button: chunk(),
    field: chunk(),
    sheet: chunk(["button"], ["inner"]),
    inner: chunk(["field"]),
  };
  const loaded = loadedWith(graph);
  const of = (name: string) => [...(loaded.get(name) ?? [])].sort();

  it("counts a chunk's own static imports and what its importer had", () => {
    expect(of("shell")).toEqual(["button", "entry", "react", "shell"]);
    expect(of("inner")).toEqual(["button", "entry", "field", "inner", "react", "sheet"]);
  });

  it("counts only what every way in has", () => {
    // From the shell `button` is there already, from sign-in `field` is: the sheet brings `button` itself, not `field`.
    expect(of("sheet")).toEqual(["button", "entry", "react", "sheet"]);
    // `button` comes with the shell or the sheet, so it is certain of nothing but what both have.
    expect(of("button")).toEqual(["button", "entry", "react"]);
  });
});
