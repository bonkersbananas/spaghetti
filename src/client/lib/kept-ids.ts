/**
 * The id of something made here whose answer never came (a comment, a thing on the shopping list, a weighing, a new
 * build for a moved print): the send may have landed. The same thing sent again (the same words to the same place,
 * after the screen said it couldn't) goes under the same id, which the server takes for the one it already has, not
 * a second one. Kept on this device for a day (a reload, a killed tab); forgotten once an answer comes.
 *
 * `what` says what is being made, so that something else gets a new id: the place and the words, for instance.
 */
const STORE = "spaghetti:kept-ids";
const KEEP_MS = 24 * 60 * 60 * 1000;

type Kept = Record<string, { id: string; at: number }>;

function read(): Kept {
  try {
    return JSON.parse(localStorage.getItem(STORE) ?? "{}") as Kept;
  } catch {
    return {};
  }
}

function write(kept: Kept) {
  const now = Date.now();
  for (const [what, entry] of Object.entries(kept)) if (now - entry.at > KEEP_MS) delete kept[what];
  try {
    if (Object.keys(kept).length) localStorage.setItem(STORE, JSON.stringify(kept));
    else localStorage.removeItem(STORE);
  } catch {
    // Private mode or storage full: a resend after a reload then gets a new id, as before.
  }
}

/** Ids being sent from this tab right now: a second, separate send of the same words is something new. */
const sending = new Set<string>();

/** Ids made in this visit (this page load): the others in the store were kept by an earlier one. */
const madeHere = new Set<string>();

/** Whether `what` has an id kept from an earlier visit, which the server may have answered since. */
export function keptInEarlierVisit(what: string): boolean {
  const before = read()[what];
  return !!before && Date.now() - before.at <= KEEP_MS && !madeHere.has(before.id) && !sending.has(before.id);
}

/** The id to make `what` under: the one its unanswered send went with, or a new one. Call `sentId` when it settles. */
export function keptId(what: string): string {
  const kept = read();
  const before = kept[what];
  if (before && Date.now() - before.at <= KEEP_MS && !sending.has(before.id)) {
    sending.add(before.id);
    return before.id;
  }
  const id = crypto.randomUUID();
  kept[what] = { id, at: Date.now() };
  write(kept);
  sending.add(id);
  madeHere.add(id);
  return id;
}

/**
 * The send of `what` under `id` is over: `answered` when the server answered it (done or refused), so the next one
 * is something new; otherwise (no answer came) its id stays for the same thing sent again.
 */
export function sentId(what: string, id: string, answered: boolean) {
  sending.delete(id);
  if (!answered) return;
  const kept = read();
  if (kept[what]?.id !== id) return;
  delete kept[what];
  write(kept);
}

/**
 * The server's list or thread holds these ids: whatever was kept under them landed, and the next one of the same
 * words is something new (the same "Done" in a thread, "PLA black" added again after it was bought). Returns what
 * each forgotten one was kept for.
 */
export function forgetLanded(ids: Iterable<string>): string[] {
  const kept = read();
  const landed = new Set(ids);
  const forgotten = Object.entries(kept)
    .filter(([, entry]) => landed.has(entry.id) && !sending.has(entry.id))
    .map(([what]) => what);
  if (!forgotten.length) return [];
  for (const what of forgotten) delete kept[what];
  write(kept);
  return forgotten;
}
