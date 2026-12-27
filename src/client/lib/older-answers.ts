import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * Answers older than a change made here. A read of an idea or build asked before a change (or while its write is on
 * its way) may have been made by the server before the change landed: taken as it is, it would undo what the person
 * just did, until the next read. So the reads wait for the writes, and one that was overtaken is asked again.
 */

/** Every item: for a change that names none, and for the lists. */
const ANY = "*";
/** A write nobody has answered for this long holds the reads up no longer. */
const WAIT_MS = 10_000;

/** The writes on their way, each with the item it is about. */
const writes = new Map<symbol, string>();
/** Calls told when a write is over. */
const waiting = new Set<() => void>();
/** How many changes were made here: of each item, of all of them, and those of no item in particular (ANY). */
const changes = new Map<string, number>();
let total = 0;

const concerns = (about: string, item: string) => about === ANY || item === ANY || about === item;
const writing = (about: string) => [...writes.values()].some((item) => concerns(about, item));
const count = (about: string) => (about === ANY ? total : (changes.get(about) ?? 0) + (changes.get(ANY) ?? 0));

/** An item was changed here (in the caches, or by a write that starts). */
export function changedHere(item: string) {
  total += 1;
  changes.set(item, (changes.get(item) ?? 0) + 1);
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
 * Notes a write as it starts; call what it returns once it is over. Uploads (a body that isn't text) are left out:
 * they can take minutes, and what they add is kept by its own rules until it lands.
 */
export function writeStarts(path: string, body: unknown): (() => void) | undefined {
  const item = body === undefined || body === null || typeof body === "string" ? itemOf(path) : undefined;
  if (item === undefined) return undefined;
  const write = Symbol(path);
  writes.set(write, item);
  changedHere(item);
  return () => {
    writes.delete(write);
    for (const told of [...waiting]) told();
  };
}

/** Resolves once no write about the item is on its way, and what its answer changes here has been changed. */
async function writesOver(about: string) {
  const until = Date.now() + WAIT_MS;
  while (writing(about) && Date.now() < until) {
    await new Promise<void>((resolve) => {
      const done = () => {
        clearTimeout(timer);
        waiting.delete(done);
        // After the caller has taken its answer, and sent what waited for it (an Undo).
        setTimeout(resolve);
      };
      const timer = setTimeout(done, until - Date.now());
      waiting.add(done);
    });
  }
}

/**
 * Asks (`ask`) for an item, or for a list of them (no `item`), such that the answer undoes nothing changed here
 * meanwhile. With nothing to show yet the first answer is taken whatever it is, and asked again right after.
 */
export async function askAfterChanges<T>(
  client: QueryClient,
  queryKey: QueryKey,
  item: string | undefined,
  ask: () => Promise<T>,
): Promise<T> {
  const about = item ?? ANY;
  const showing = () => client.getQueryData(queryKey) !== undefined;
  for (;;) {
    const shown = showing();
    if (shown) await writesOver(about);
    const before = count(about);
    const early = !shown && writing(about);
    const answer = await ask();
    if (!early && count(about) === before) return answer;
    if (showing()) continue;
    void writesOver(about).then(() => setTimeout(() => void client.invalidateQueries({ queryKey, exact: true })));
    return answer;
  }
}
