import type { Item } from "@shared/api";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { itemKeys } from "./item-keys";

/**
 * Answers older than a change made here. A read of an idea or build asked before a change (or while its write is on
 * its way) may have been made by the server before the change landed: taken as it is, it would undo what the person
 * just did, until the next read. So an idea or build changed here meanwhile stays as it is shown, whole, and every
 * other one is the server's.
 *
 * A read never waits and never asks twice: however slow the line and however fast the changes, there are as many
 * reads as were asked for. One more follows once the changes have stopped, for what the kept item may have hidden.
 */

/** For a write whose path names no item. */
const ANY = "*";
/** Without a change for this long, the changes have stopped. More than the pause between two saves while typing. */
const QUIET_MS = 5000;

/** The writes on their way, each with the items it brings the server: however long it takes, those are not there yet. */
const writes = new Map<symbol, ReadonlySet<string>>();
/** The items changed here in a way the server may not have yet. */
const unsettled = new Set<string>();
/** For each read on its way, the items its answer may be too old for. */
const reads = new Set<Set<string>>();
/** When each item was last changed here. */
const changedAt = new Map<string, number>();

/** Changes with no write on its way are on the server (or were put back): the reads asked from now on know of them. */
function settle() {
  for (const id of unsettled) if (![...writes.values()].some((items) => items.has(id))) unsettled.delete(id);
}
// Once this turn is over: a change's write starts right after it, and what waits for a write (an Undo) right after that.
const settleSoon = () => void setTimeout(settle);

/** An item was changed in the caches here: some of it, or it came or went. (Not one that isn't in them.) */
export function changedHere(id: string) {
  changedAt.set(id, Date.now());
  for (const items of [unsettled, ...reads]) items.add(id);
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
 * Notes a write as it starts; call what it returns once it is over. `api()` does this; a write that first waits (for
 * other items' writes, or a pause in the taps) notes itself as the wait starts, or its changes would count as settled
 * meanwhile. Uploads (a body that isn't text) are left out: they can take minutes, and what they add is kept by its
 * own rules until it lands.
 */
export function writeStarts(path: string, body: unknown): (() => void) | undefined {
  const item = body === undefined || body === null || typeof body === "string" ? itemOf(path) : undefined;
  if (item === undefined) return undefined;
  const write = Symbol(path);
  // What a path that names no item is about was changed just now: a write starts right after its change.
  writes.set(write, item === ANY ? new Set(unsettled) : new Set([item]));
  return () => {
    writes.delete(write);
    settleSoon();
  };
}

/** The item as it is shown: its page's copy, else its list's; nothing when it went. */
function shownItem(client: QueryClient, id: string): Item | undefined {
  const detail = client.getQueryData<Item | null>(itemKeys.detail(id));
  if (detail !== undefined) return detail ?? undefined;
  for (const list of ["ideas", "builds"] as const) {
    const found = client.getQueryData<Item[]>(itemKeys.list(list))?.find((item) => item.id === id);
    if (found) return found;
  }
  return undefined;
}

/** A list's answer with these items as the list shows them: there, or gone (deleted, or in the other list). */
function keptList(client: QueryClient, ideas: boolean, changed: ReadonlySet<string>, answer: Item[]): Item[] {
  const items = new Map(answer.map((item) => [item.id, item]));
  // Its own copies: the one an idea's page left behind can be older. Without a list yet, what else is here.
  const list = client.getQueryData<Item[]>(itemKeys.list(ideas ? "ideas" : "builds"));
  for (const id of changed) {
    const shown = list ? list.find((item) => item.id === id) : shownItem(client, id);
    if (shown && (shown.stage === "idea") === ideas) items.set(id, shown);
    else items.delete(id);
  }
  return [...items.values()].sort((a, b) => b.createdAt - a.createdAt || (b.id > a.id ? 1 : -1));
}

/** The reads still to be asked again once the changes stop, by key, and which read wanted that (by count). */
const again = new Map<string, { timer: ReturnType<typeof setTimeout>; read: number }>();
let asked = 0;

/** Asks for the key once more when the items kept over its answer are on the server and haven't changed for a while. */
function askOnceQuiet(client: QueryClient, queryKey: QueryKey, kept: ReadonlySet<string>, read: number) {
  const key = JSON.stringify(queryKey);
  clearTimeout(again.get(key)?.timer);
  const ids = [...kept];
  const last = Math.max(...ids.map((id) => changedAt.get(id) ?? 0));
  const left = ids.some((id) => unsettled.has(id)) ? QUIET_MS : Math.max(0, last + QUIET_MS - Date.now());
  const look = () => {
    if (left > 0) return askOnceQuiet(client, queryKey, kept, read);
    again.delete(key);
    void client.invalidateQueries({ queryKey, exact: true });
  };
  again.set(key, { timer: setTimeout(look, left), read });
}

/**
 * Asks (`ask`) once for an item, or for one of the two lists (no `item`), and returns the answer with what was changed
 * here since as it is shown. Then the key is asked once more when the changes have stopped.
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
  const changed = new Set(unsettled);
  reads.add(changed);
  let answer: T;
  try {
    answer = await ask();
  } finally {
    reads.delete(changed);
  }
  if (item === undefined ? changed.size : changed.has(item)) {
    askOnceQuiet(client, queryKey, item === undefined ? changed : new Set([item]), read);
    if (item !== undefined) return (shownItem(client, item) ?? null) as T;
    return keptList(client, key === JSON.stringify(itemKeys.list("ideas")), changed, answer as Item[]) as T;
  }
  // Nothing was changed since it was asked: it is what the read still to come was for.
  const later = again.get(key);
  if (later && later.read < read) {
    clearTimeout(later.timer);
    again.delete(key);
  }
  return answer;
}
