import type { OutboxEntry } from "./outbox";

/**
 * An entry saved by a version from before `asks` (January 1, 2027), which marked what an Undo had yet to bring back. Its
 * own file, loaded only for such an entry: it can go once no device has one left.
 */
export function withAsks(entry: OutboxEntry): OutboxEntry {
  const { back, ...kept } = entry as OutboxEntry & { back?: number };
  const undone = (thing?: object) => !!thing && "undone" in thing && !!thing.undone;
  const paths = [
    ...(back || undone(entry.create) ? [`/items/${entry.itemId}`] : []),
    ...(entry.attempts ?? []).filter(undone).map((attempt) => `/attempts/${attempt.id}`),
  ];
  if (!paths.length) return entry;
  const without = <T extends object>(thing: T): T => ({ ...thing, undone: undefined });
  return {
    ...kept,
    asks: paths.map((path) => ({ path, back: true, key: crypto.randomUUID() })),
    create: entry.create && without(entry.create),
    attempts: entry.attempts?.map(without),
  };
}
