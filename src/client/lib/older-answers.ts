import type { Item } from "@shared/api";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { itemKeys } from "./item-keys";

/**
 * Answers older than a change made here. A read of an idea or build asked before a change (or while its write is on
 * its way) may have been made by the server before the change landed: taken as it is, it would undo what the person
 * just did, until the next read. So what was changed here meanwhile is put over the answer, and only that: the field,
 * and in a list of photos, attempts, parts or files the row's field. The rest is the server's, the other phone's
 * words too: a note is saved whole, so an old one left in its field would be saved over them.
 *
 * A read never waits and never asks twice: however slow the line and however fast the changes, there are as many
 * reads as were asked for. One more follows once the changes have stopped, for what the kept fields may have hidden.
 */

/** For a write whose path names no item. */
const ANY = "*";
/** Without a change for this long, the changes have stopped. More than the pause between two saves while typing. */
const QUIET_MS = 5000;

/** A change made here: the item before it and after it (one that came has no `before`, one that went a null `after`). */
interface Change {
  id: string;
  before: Item | undefined;
  /** Undefined once the item came or went again since, which says it all. */
  after: Item | null | undefined;
  /** The writes on their way that bring it to the server: however long they take, it is not there yet. */
  writes: Set<symbol>;
  /** Made in this turn: a write that starts now is its own. */
  fresh: boolean;
  /** Its own write has started: once that is over, the server has it. */
  sent: boolean;
}

/** The changes made here that the server may not have yet, in order. */
let changes: Change[] = [];
/** For each read on its way, the changes its answer may be too old for. */
const reads = new Set<Change[]>();
/** When each item was last changed here, or that was saved. */
const changedAt = new Map<string, number>();

/** Changes with no write on its way are on the server (or were put back): the reads asked from now on know of them. */
function settle() {
  changes = changes.filter((change) => {
    change.fresh = false;
    return change.writes.size;
  });
}
// Once this turn is over: a change's write starts right after it, and what waits for a write (an Undo) right after that.
const settleSoon = () => void setTimeout(settle);

type Row = Record<string, unknown> & { id: string };
const isRow = (value: unknown): value is Row => !!(value as Row | null)?.id;
const isRows = (value: unknown): value is Row[] => Array.isArray(value) && value.every(isRow);
/** Whether two copies say the same. When they were last saved doesn't count. */
const text = (value: unknown) => JSON.stringify(value, (key, one) => (key === "updatedAt" ? 0 : one));
const same = (before: unknown, after: unknown) => before === after || text(before) === text(after);

/** What differs between `before` and `after` put over `theirs`: by field, and in a list of rows by row and its field. */
function put(before: unknown, after: unknown, theirs: unknown): unknown {
  if (same(before, after)) return theirs;
  if (isRows(before) && isRows(after)) {
    const rows = new Map((isRows(theirs) ? theirs : []).map((row) => [row.id, row]));
    for (const { id } of before) if (!after.some((row) => row.id === id)) rows.delete(id);
    for (const row of after) {
      const old = before.find((one) => one.id === row.id);
      // One the server has no more stays gone.
      if (!old || rows.has(row.id)) rows.set(row.id, put(old, row, rows.get(row.id)) as Row);
    }
    return [...rows.values()].sort((a, b) => ((a.position as number) ?? 0) - ((b.position as number) ?? 0));
  }
  if (!isRow(before) || !isRow(after) || !isRow(theirs)) return after;
  const mixed: Row = { ...theirs };
  for (const field in { ...before, ...after }) mixed[field] = put(before[field], after[field], theirs[field]);
  return mixed;
}

/** An item was changed in the caches here, or came (no `before`) or went (no `after`). */
export function changedHere(id: string, after: Item | null, before?: Item) {
  if (before && same(before, after)) return;
  // Until its own write starts it may wait for that of an older change of the same field or row (or of the same turn:
  // the item's other copy): one that would undo this one if it were put over it.
  const writes = new Set<symbol>();
  for (const change of changes) {
    if (change.id !== id) continue;
    const over = change.before && change.after && after && put(change.before, change.after, after);
    if (change.fresh || !before || !after || (over && !same(over, after)))
      for (const write of change.writes) writes.add(write);
    // The older one no longer says what this one does, whichever is saved first.
    if (!before || !after) change.after = undefined;
    else {
      if (change.before) change.before = put(before, after, change.before) as Item;
      if (change.after) change.after = put(before, after, change.after) as Item;
    }
  }
  const change = { id, before, after, writes, fresh: true, sent: false };
  for (const list of [changes, ...reads]) list.push(change);
  changedAt.set(id, Date.now());
  settleSoon();
}

/** The server's answer about an item (nothing: it has none) with the changes made here put over it. */
function withChanges(id: string, answer: Item | null | undefined, made: Change[]): Item | null | undefined {
  let item = answer;
  for (const { id: of, before, after } of made) {
    if (of !== id || after === undefined) continue;
    if (!after) item = null;
    else if (item) item = before ? (put(before, after, item) as Item) : item;
    // Made or brought back, or gone to the other list, whose answer may not have it yet.
    else if (!before || (before.stage === "idea") !== (after.stage === "idea")) item = after;
  }
  return item;
}

/** The item a write is about, ANY when its path doesn't say, undefined when it changes no item. */
function itemOf(path: string): string | undefined {
  const [, root, id, part] = path.split(/[/?]/);
  // An attempt's, a photo's or a file's path doesn't say whose it is.
  if (root === "attempts" || root === "photos" || root === "files") return ANY;
  if (root !== "items") return undefined;
  // Comments are no part of the item. A draft keeps its request open for as long as Claude reads the page.
  if (part === "comments" || part === "draft") return undefined;
  // A move changes the build it goes to as well, which its path doesn't name.
  return !id || id === "up-next" || part === "move" || part === "unmove" ? ANY : id;
}

/**
 * Notes a write as it starts; call what it returns once it is over. It brings the changes no write of their own has
 * started for: those made just now, and those that waited for another write. `api()` does this; a write that first
 * waits for other items' writes, or for a pause in the taps, notes itself as the wait starts, or its changes would
 * count as settled meanwhile. Uploads (a body that isn't text) are left out: they can take minutes, and what they add
 * is kept by its own rules until it lands.
 */
export function writeStarts(path: string, body: unknown): (() => void) | undefined {
  const item = body === undefined || body === null || typeof body === "string" ? itemOf(path) : undefined;
  if (item === undefined) return undefined;
  const write = Symbol(path);
  for (const change of changes) {
    if (change.sent || (item !== ANY && item !== change.id)) continue;
    // Its own: it waits for no other.
    if (change.fresh) change.writes.clear();
    change.writes.add(write);
    change.sent = change.fresh;
  }
  return () => {
    for (const { id, writes } of changes) if (writes.delete(write)) changedAt.set(id, Date.now());
    settleSoon();
  };
}

/** The reads still to be asked again once the changes stop, by key, and which read wanted that (by count). */
const again = new Map<string, { timer: ReturnType<typeof setTimeout>; read: number }>();
let asked = 0;

/** Asks for the key once more when the items kept over its answer are on the server and haven't changed for a while. */
function askOnceQuiet(client: QueryClient, queryKey: QueryKey, ids: string[], read: number) {
  const key = JSON.stringify(queryKey);
  clearTimeout(again.get(key)?.timer);
  const last = Math.max(...ids.map((id) => changedAt.get(id) ?? 0));
  const left = changes.some(({ id }) => ids.includes(id)) ? QUIET_MS : Math.max(0, last + QUIET_MS - Date.now());
  const look = () => {
    if (left > 0) return askOnceQuiet(client, queryKey, ids, read);
    again.delete(key);
    void client.invalidateQueries({ queryKey, exact: true });
  };
  again.set(key, { timer: setTimeout(look, left), read });
}

/**
 * Asks (`ask`) once for an item, or for one of the two lists (no `item`), and returns the answer with what was changed
 * here since put over it. Then the key is asked once more when the changes have stopped.
 */
export async function askAfterChanges<T>(
  client: QueryClient,
  queryKey: QueryKey,
  item: string | undefined,
  ask: () => Promise<T>,
): Promise<T> {
  const key = JSON.stringify(queryKey);
  asked += 1;
  const read = asked;
  // Not those whose own write is over: the server has them, and may have newer ones since.
  const changed = changes.filter(({ writes, sent }) => writes.size || !sent);
  reads.add(changed);
  let answer: T;
  try {
    answer = await ask();
  } finally {
    reads.delete(changed);
  }
  const ids = [...new Set(changed.map(({ id }) => id))].filter((id) => item === undefined || id === item);
  if (ids.length) {
    askOnceQuiet(client, queryKey, ids, read);
    if (item !== undefined) return (withChanges(item, answer as Item | null, changed) ?? null) as T;
    const ideas = key === JSON.stringify(itemKeys.list("ideas"));
    const items = new Map((answer as Item[]).map((one) => [one.id, one]));
    for (const id of ids) {
      const one = withChanges(id, items.get(id), changed);
      if (one && (one.stage === "idea") === ideas) items.set(id, one);
      else items.delete(id);
    }
    return [...items.values()].sort((a, b) => b.createdAt - a.createdAt || (b.id > a.id ? 1 : -1)) as T;
  }
  // Nothing was changed since it was asked: it is what the read still to come was for.
  const later = again.get(key);
  if (later && later.read < read) {
    clearTimeout(later.timer);
    again.delete(key);
  }
  return answer;
}
