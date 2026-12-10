/**
 * The small helpers that order attempts and merge their words, apart from attempt-changes.ts (which exports them
 * again): the app's item cache, in every screen's first load, needs these and not the settings diff next to them.
 */

/** Attempts in the order they were printed: the first is attempt 1. */
export function byPrintTime<T extends { printedAt: number; createdAt: number; id: string }>(attempts: T[]): T[] {
  return [...attempts].sort((a, b) => a.printedAt - b.printedAt || a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1));
}

/**
 * Adds a line to an attempt's note without losing what is there: an empty
 * note takes it as is, and the same line twice (a retried request) stays once.
 */
export function mergeNote(existing: string, added: string): string {
  const line = added.trim();
  const before = existing.trim();
  if (!line) return existing;
  if (!before) return line;
  return before.includes(line) ? existing : `${before} · ${line}`;
}

/** Tag slugs of both lists, each once, in order. */
export const unionTags = (a: readonly string[], b: readonly string[]): string[] => [...new Set([...a, ...b])];
