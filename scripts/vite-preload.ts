/**
 * Vite plugin that keeps the lists of files to preload small. Vite writes them, and the file names in them, into the
 * importing chunk, so they are part of every screen's first load.
 *
 * It names a chunk by its content hash alone (hashed names don't compress), keeping the name of the few that a test or
 * the service worker finds by it. And it leaves out of each dynamic import's list the chunks that are certainly
 * loaded already when the importing chunk runs. A chunk that is already loaded is never fetched again, so dropping it from a list
 * changes no request: what is left is exactly what a tap still has to fetch, all at once.
 */
import type { Plugin } from "vite";

/**
 * The chunks that keep their names in the built files: e2e specs stand in front of them by name, the first-load check
 * looks for the ones no screen may load, and the service worker leaves the 3D viewer's out. A spec that routes another
 * chunk adds it here. SPAGHETTI_CHUNK_NAMES=1 keeps every name, to see what is what (the files are bigger then).
 */
const NAMED = new Set([
  "AccountMenu",
  "BuildsBed",
  "CommandPalette",
  "PrintViewer",
  "ShortcutOverlay",
  "Thread",
  "ToastHost",
  "builds._buildId",
  "drag-measure",
  "ideas.index",
  "images",
  "live",
  "motion-max",
  "passkey-offer-show",
  "passkeys",
  "push",
  "read",
  "scene",
  "search",
  "styleguide",
  "viewport-nudges",
]);

export function chunkFileName({ name }: { name: string }): string {
  const named = NAMED.has(name) || !!process.env.SPAGHETTI_CHUNK_NAMES;
  return named ? "assets/[name]-[hash].js" : "assets/[hash].js";
}

export type ChunkGraph = Record<string, { isEntry: boolean; imports: string[]; dynamicImports: string[] }>;

/** A chunk and everything it imports statically. */
function closureOf(graph: ChunkGraph, start: string): Set<string> {
  const found = new Set([start]);
  for (const name of found) for (const next of graph[name]?.imports ?? []) found.add(next);
  return found;
}

/**
 * For each chunk, the chunks certainly loaded whenever its code runs. A chunk is loaded by a root that reaches it
 * statically: an HTML entry, or a dynamic import, which brings its own static imports and comes after everything its
 * importer had. With several ways in, only what all of them have counts.
 */
export function loadedWith(graph: ChunkGraph): Map<string, Set<string>> {
  const names = Object.keys(graph);
  const importers = new Map<string, string[]>();
  for (const name of names) {
    for (const target of graph[name]?.dynamicImports ?? []) {
      importers.set(target, [...(importers.get(target) ?? []), name]);
    }
  }
  const roots = names.filter((name) => graph[name]?.isEntry || importers.has(name));
  const closures = new Map(roots.map((root) => [root, closureOf(graph, root)]));
  const common = (sets: Set<string>[]) => {
    const [first = new Set<string>(), ...rest] = sets;
    return new Set([...first].filter((name) => rest.every((set) => set.has(name))));
  };
  // Start from "everything" and take away until nothing changes.
  const loaded = new Map(names.map((name) => [name, new Set(names)]));
  for (let changed = true; changed; ) {
    changed = false;
    const reached = new Map<string, Set<string>[]>();
    for (const [root, closure] of closures) {
      const before = graph[root]?.isEntry
        ? []
        : [...common((importers.get(root) ?? []).map((i) => loaded.get(i) ?? new Set()))];
      const after = new Set([...closure, ...before]);
      for (const name of closure) reached.set(name, [...(reached.get(name) ?? []), after]);
    }
    for (const name of names) {
      const next = common(reached.get(name) ?? []);
      if (next.size === loaded.get(name)?.size) continue;
      loaded.set(name, next);
      changed = true;
    }
  }
  return loaded;
}

export function preloadLists() {
  let loaded = new Map<string, Set<string>>();
  const plugin: Plugin = {
    name: "spaghetti:preload-lists",
    apply: "build",
    config: () => ({
      environments: { client: { build: { rolldownOptions: { output: { chunkFileNames: chunkFileName } } } } },
    }),
    generateBundle: {
      // Before Vite writes the lists.
      order: "pre",
      handler(_options, bundle) {
        if (this.environment.name !== "client") return;
        const graph: ChunkGraph = {};
        for (const [name, file] of Object.entries(bundle)) if (file.type === "chunk") graph[name] = file;
        loaded = loadedWith(graph);
      },
    },
  };
  /** build.modulePreload.resolveDependencies: `hostId` is the chunk the list is written into. */
  const resolveDependencies = (_file: string, deps: string[], { hostId }: { hostId: string }) => {
    const there = loaded.get(hostId);
    return there ? deps.filter((dep) => !there.has(dep)) : deps;
  };
  return { plugin, resolveDependencies };
}
