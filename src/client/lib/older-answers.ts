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
/** The path of a change that is the item itself: it came (the item) or went (null). */
const ITSELF = "";
/** Without a change for this long, the changes have stopped. More than the pause between two saves while typing. */
const QUIET_MS = 5000;

/** What a field was changed to here. The path is "note", or for a row of a list "photos/<id>" or "attempts/<id>/note". */
interface Change {
  value: unknown;
  /** The writes on their way that bring it to the server: however long they take, it is not there yet. */
  writes: Set<symbol>;
  /** Made in this turn: a write that starts now is its own. */
  fresh: boolean;
  /** Its own write has started: once that is over, the server has it. */
  sent: boolean;
}
type Values = Map<string, unknown>;

/** The changes made here that the server may not have yet, by item and path. */
const changes = new Map<string, Map<string, Change>>();
/** For each read on its way, the changes its answer may be too old for. */
const reads = new Set<Map<string, Values>>();
/** When each item was last changed here, or that was saved. */
const changedAt = new Map<string, number>();

/** Changes with no write on its way are on the server (or were put back): the reads asked from now on know of them. */
function settle() {
  for (const [id, paths] of changes) {
    for (const [path, change] of paths) {
      change.fresh = false;
      if (!change.writes.size) paths.delete(path);
    }
    if (!paths.size) changes.delete(id);
  }
}
// Once this turn is over: a change's write starts right after it, and what waits for a write (an Undo) right after that.
const settleSoon = () => void setTimeout(settle);

function keep(read: Map<string, Values>, id: string, path: string, value: unknown) {
  const values = read.get(id) ?? new Map();
  // The latest last: a photo's place after the photo itself.
  values.delete(path);
  read.set(id, values.set(path, value));
}

type Fields = Record<string, unknown>;
type Row = Fields & { id: string };
const isRows = (value: unknown): value is Row[] => Array.isArray(value) && value.every((row) => row?.id);

/** The paths that differ between two copies. When it was last saved is the server's to say. */
function differences(before: object, after: object): string[] {
  const [was, is] = [before as Fields, after as Fields];
  return [...new Set([...Object.keys(was), ...Object.keys(is)])].flatMap((field) => {
    const [from, to] = [was[field], is[field]];
    if (from === to || field === "updatedAt") return [];
    if (!isRows(from) || !isRows(to)) return [field];
    return [...new Set([...from, ...to].map((row) => row.id))].flatMap((id) => {
      const [old, row] = [from, to].map((rows) => rows.find((one) => one.id === id));
      if (old === row) return [];
      return old && row ? differences(old, row).map((path) => `${field}/${id}/${path}`) : [`${field}/${id}`];
    });
  });
}

function valueAt(item: Item | null, path: string): unknown {
  if (path === ITSELF) return item;
  const [field = "", id, part] = path.split("/");
  const value = (item as unknown as Fields | null)?.[field];
  if (id === undefined) return value;
  const row = isRows(value) ? value.find((one) => one.id === id) : undefined;
  return part === undefined ? row : row?.[part];
}

/** An item was changed in the caches here, or came (no `before`) or went (no `after`). */
export function changedHere(id: string, after: Item | null, before?: Item) {
  const changed = after && before ? differences(before, after) : [];
  // One that goes to the other list comes there: that list's answer may not have it.
  if (!after || !before || (after.stage === "idea") !== (before.stage === "idea")) changed.push(ITSELF);
  if (!changed.length) return;
  changedAt.set(id, Date.now());
  const paths = changes.get(id) ?? new Map<string, Change>();
  changes.set(id, paths);
  for (const path of changed) {
    const value = valueAt(after, path);
    paths.set(path, { value, writes: new Set(paths.get(path)?.writes), fresh: true, sent: false });
    for (const read of reads) keep(read, id, path, value);
  }
  // A part still being added that got another name meanwhile is kept with that name.
  for (const [path, change] of paths) change.value = valueAt(after, path);
  settleSoon();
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
  for (const [id, paths] of changes) {
    if (item !== ANY && item !== id) continue;
    for (const [at, change] of paths) {
      if (change.sent) continue;
      change.writes.add(write);
      change.sent = change.fresh;
      // Also for a read asked between the write it waited for and this one.
      for (const read of reads) keep(read, id, at, change.value);
    }
  }
  return () => {
    for (const [id, paths] of changes)
      for (const { writes } of paths.values()) if (writes.delete(write)) changedAt.set(id, Date.now());
    settleSoon();
  };
}

/** A list with a row put in, or taken out (no row), in its order. */
function withRow(rows: Row[], id: string, row: Row | undefined): Row[] {
  const next = rows.some((one) => one.id === id)
    ? rows.flatMap((one) => (one.id === id ? (row ?? []) : one))
    : [...rows, ...(row ? [row] : [])];
  const place = (one: Row, field: string) => (one[field] as number | undefined) ?? 0;
  return next.sort(
    (a, b) => place(a, "position") - place(b, "position") || place(a, "createdAt") - place(b, "createdAt"),
  );
}

/** The server's answer about an item (or that it has none) with what was changed here put over it. */
function merged(answer: Item | null | undefined, values: Values): Item | null {
  const itself = values.get(ITSELF) as Item | null | undefined;
  const from = itself === null ? null : (answer ?? itself);
  if (!from) return null;
  const item = { ...from } as unknown as Fields;
  for (const [path, value] of values) {
    const [field = "", id, part] = path.split("/");
    if (!field) continue;
    const rows = (item[field] ?? []) as Row[];
    const row = part === undefined ? undefined : rows.find((one) => one.id === id);
    if (id === undefined) item[field] = value;
    else if (part === undefined) item[field] = withRow(rows, id, value as Row | undefined);
    // A row the server has no more stays gone.
    else if (row) item[field] = withRow(rows, id, { ...row, [part]: value });
  }
  return item as unknown as Item;
}

/** The reads still to be asked again once the changes stop, by key, and which read wanted that (by count). */
const again = new Map<string, { timer: ReturnType<typeof setTimeout>; read: number }>();
let asked = 0;

/** Asks for the key once more when the items kept over its answer are on the server and haven't changed for a while. */
function askOnceQuiet(client: QueryClient, queryKey: QueryKey, ids: string[], read: number) {
  const key = JSON.stringify(queryKey);
  clearTimeout(again.get(key)?.timer);
  const last = Math.max(...ids.map((id) => changedAt.get(id) ?? 0));
  const left = ids.some((id) => changes.has(id)) ? QUIET_MS : Math.max(0, last + QUIET_MS - Date.now());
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
  const changed = new Map<string, Values>();
  for (const [id, paths] of changes)
    for (const [path, { value, writes, sent }] of paths) if (writes.size || !sent) keep(changed, id, path, value);
  reads.add(changed);
  let answer: T;
  try {
    answer = await ask();
  } finally {
    reads.delete(changed);
  }
  if (item !== undefined) {
    const values = changed.get(item);
    if (values) {
      askOnceQuiet(client, queryKey, [item], read);
      return merged(answer as Item | null, values) as T;
    }
  } else if (changed.size) {
    askOnceQuiet(client, queryKey, [...changed.keys()], read);
    const ideas = key === JSON.stringify(itemKeys.list("ideas"));
    const items = new Map((answer as Item[]).map((one) => [one.id, one]));
    for (const [id, values] of changed) {
      const one = merged(items.get(id), values);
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
