import type { Item } from "@shared/api";
import type { QueryClient, QueryKey } from "@tanstack/react-query";
import { itemKeys } from "./item-keys";

/**
 * Answers older than a change made here. A read of an idea or build asked before a change (or while its write is on
 * its way) may have been made by the server before the change landed: taken as it is, it would undo what the person
 * just did, until the next read. So such an answer is taken with what was changed here meanwhile kept over it: just
 * that field, tag list, part, photo or attempt, and the rest is the server's, news from the other phone included.
 *
 * A read never waits and never asks twice: however slow the line and however fast the changes, there are as many
 * reads as were asked for. One more follows once the changes have stopped, for what the kept fields may have hidden.
 */

/** Every item: for a write whose path names none, and for the lists. */
const ANY = "*";
/** A write nobody has answered for this long since it started is not waited for: what the server says stands. */
const WAIT_MS = 10_000;
/** Without a change for this long, the changes have stopped. More than the pause between two saves while typing. */
const QUIET_MS = 5000;

/** What was changed: all of it (`true`), or some of its fields, or of its things by their id. */
type Touched = true | ReadonlyMap<string, Touched>;
type Fields = Record<string, unknown>;
type Thing = Fields & { id: string };

const isObject = (value: unknown): value is Fields =>
  typeof value === "object" && value !== null && !Array.isArray(value);
/** A list of things with ids (parts, photos, attempts), which are told apart by them. */
const isThings = (value: unknown): value is Thing[] =>
  Array.isArray(value) && value.every((one) => isObject(one) && typeof one.id === "string");
const byId = (things: Thing[]): Fields => Object.fromEntries(things.map((thing) => [thing.id, thing]));

/** What differs between two copies, or nothing. */
export function touchedBetween(before: unknown, after: unknown): Touched | undefined {
  if (before === after) return undefined;
  const [a, b] = isThings(before) && isThings(after) ? [byId(before), byId(after)] : [before, after];
  if (!isObject(a) || !isObject(b)) return JSON.stringify(a) === JSON.stringify(b) ? undefined : true;
  const touched = new Map<string, Touched>();
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const one = touchedBetween(a[key], b[key]);
    if (one) touched.set(key, one);
  }
  return touched.size ? touched : undefined;
}

function both(a: Touched | undefined, b: Touched): Touched {
  if (!a) return b;
  if (a === true || b === true) return true;
  const all = new Map(a);
  for (const [key, one] of b) all.set(key, both(all.get(key), one));
  return all;
}

/** The answer with what was touched as it is shown. */
export function keepTouched(touched: Touched, shown: unknown, answer: unknown): unknown {
  if (touched === true) return shown;
  if (isThings(shown) && isThings(answer)) {
    const here = byId(shown);
    const there = byId(answer);
    const kept = answer.flatMap((thing) => {
      const one = touched.get(thing.id);
      if (!one) return [thing];
      // Taken off here.
      if (!here[thing.id]) return [];
      return [keepTouched(one, here[thing.id], thing) as Thing];
    });
    // Added here. One that was only changed here and isn't in the answer was taken off by the other person.
    kept.push(...shown.filter((thing) => touched.get(thing.id) === true && !there[thing.id]));
    return kept.every((thing) => typeof thing.position === "number")
      ? kept.sort((a, b) => (a.position as number) - (b.position as number))
      : kept;
  }
  if (!isObject(shown) || !isObject(answer)) return shown;
  const kept = { ...answer };
  for (const [key, one] of touched) kept[key] = keepTouched(one, shown[key], answer[key]);
  return kept;
}

type Changes = Map<string, Touched>;
const add = (changes: Changes, id: string, touched: Touched) => changes.set(id, both(changes.get(id), touched));

/** The writes on their way, each with the item it is about and when it started. */
const writes = new Map<symbol, { item: string; at: number }>();
/** What was changed here, by item, that the server may not have yet. */
const unsettled: Changes = new Map();
/** What the answer of each read on its way may be older than. */
const reads = new Set<Changes>();
/** When each item was last changed here. */
const changedAt = new Map<string, number>();

const concerns = (about: string, item: string) => about === ANY || item === ANY || about === item;
const writing = (about: string) => {
  const since = Date.now() - WAIT_MS;
  return [...writes.values()].some(({ item, at }) => at > since && concerns(about, item));
};

/** Changes with no write on its way are on the server (or were put back): the reads asked from now on know of them. */
function settle() {
  for (const id of unsettled.keys()) if (!writing(id)) unsettled.delete(id);
}
// Once this turn is over: a change's write starts right after it, and what waits for a write (an Undo) right after that.
const settleSoon = () => void setTimeout(settle);

/** An item was changed in the caches here (`before` or `after` missing: it came, or went). */
export function changedHere(id: string, before?: Partial<Item> | null, after?: Partial<Item> | null) {
  changedAt.set(id, Date.now());
  const touched = before && after ? touchedBetween(before, after) : before || after ? true : undefined;
  if (!touched) return;
  for (const changes of [unsettled, ...reads]) add(changes, id, touched);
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
 * Notes a write as it starts; call what it returns once it is over. `api()` does this; a write that first waits for
 * other items' notes itself as the wait starts, or its changes would count as settled meanwhile. Uploads (a body that isn't text) are left out:
 * they can take minutes, and what they add is kept by its own rules until it lands.
 */
export function writeStarts(path: string, body: unknown): (() => void) | undefined {
  const item = body === undefined || body === null || typeof body === "string" ? itemOf(path) : undefined;
  if (item === undefined) return undefined;
  const write = Symbol(path);
  writes.set(write, { item, at: Date.now() });
  const expired = setTimeout(settle, WAIT_MS);
  return () => {
    writes.delete(write);
    clearTimeout(expired);
    settleSoon();
  };
}

const isIdea = (item: Pick<Item, "stage">) => item.stage === "idea";

/** The item as it is shown: its page's copy, else its list's. */
function shownItem(client: QueryClient, id: string): Item | undefined {
  const detail = client.getQueryData<Item | null>(itemKeys.detail(id));
  if (detail) return detail;
  for (const list of ["ideas", "builds"] as const) {
    const found = client.getQueryData<Item[]>(itemKeys.list(list))?.find((item) => item.id === id);
    if (found) return found;
  }
  return undefined;
}

/** An item's answer with what was changed here kept over it. */
function keptItem(client: QueryClient, id: string, touched: Touched, answer: Item | null): Item | null {
  const shown = shownItem(client, id);
  if (touched === true) return shown ?? null;
  return shown && answer ? (keepTouched(touched, shown, answer) as Item) : answer;
}

/** The same for a list: what came to it, left it or moved to the other list here did so whatever the answer says. */
function keptList(client: QueryClient, ideas: boolean, changes: Changes, answer: Item[]): Item[] {
  const there = new Map(answer.map((item) => [item.id, item]));
  let came = false;
  for (const [id, touched] of changes) {
    const old = there.get(id);
    // Not in the answer: the other person's doing, unless it came to this list here.
    if (!old && touched !== true && !touched.has("stage")) continue;
    const item = old || touched === true ? keptItem(client, id, touched, old ?? null) : shownItem(client, id);
    if (item && isIdea(item) === ideas) {
      there.set(id, item);
      came ||= !old;
    } else there.delete(id);
  }
  const items = [...there.values()];
  return came ? items.sort((a, b) => b.createdAt - a.createdAt || (b.id > a.id ? 1 : -1)) : items;
}

/** The reads still to be asked again once the changes stop, by key, and which read wanted that (by count). */
const again = new Map<string, { timer: ReturnType<typeof setTimeout>; read: number }>();
let asked = 0;

function askOnceQuiet(client: QueryClient, queryKey: QueryKey, about: string, read: number) {
  const key = JSON.stringify(queryKey);
  clearTimeout(again.get(key)?.timer);
  const look = () => {
    const last = about === ANY ? Math.max(0, ...changedAt.values()) : (changedAt.get(about) ?? 0);
    if (writing(about) || Date.now() - last < QUIET_MS) return askOnceQuiet(client, queryKey, about, read);
    again.delete(key);
    void client.invalidateQueries({ queryKey, exact: true });
  };
  again.set(key, { timer: setTimeout(look, QUIET_MS), read });
}

/**
 * Asks (`ask`) once for an item, or for one of the two lists (no `item`), and returns the answer with what was changed
 * here since kept over it. When that hid something of the answer, the key is asked again once the changes have stopped.
 */
export async function askAfterChanges<T>(
  client: QueryClient,
  queryKey: QueryKey,
  item: string | undefined,
  ask: () => Promise<T>,
): Promise<T> {
  const about = item ?? ANY;
  const key = JSON.stringify(queryKey);
  asked += 1;
  const read = asked;
  const changes: Changes = new Map(unsettled);
  reads.add(changes);
  let answer: T;
  try {
    answer = await ask();
  } finally {
    reads.delete(changes);
  }
  let kept: unknown = answer;
  if (item !== undefined) {
    const touched = changes.get(item);
    if (touched) kept = keptItem(client, item, touched, answer as Item | null);
  } else if (changes.size) {
    kept = keptList(client, key === JSON.stringify(itemKeys.list("ideas")), changes, answer as Item[]);
  }
  if (kept !== answer && touchedBetween(answer, kept)) {
    askOnceQuiet(client, queryKey, about, read);
    return kept as T;
  }
  // An answer that knows of every change is what the read still to come was for.
  const later = again.get(key);
  if (later && later.read < read) {
    clearTimeout(later.timer);
    again.delete(key);
  }
  return answer;
}
