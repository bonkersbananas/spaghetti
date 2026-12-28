/**
 * Sends of something made here (a comment, a thing on the shopping list, a weighing, a new build for a moved print)
 * that no answer has settled yet, kept on this device by the id they go under (docs/decisions/0083). The server takes
 * a known id for the thing it already has, so a send made again under its id is never a second one: this is how a lost
 * answer is made safe.
 *
 * - A send is kept from the moment it starts (`keptId`) until an answer comes (`sentId`), also across a reload or a
 *   killed page. With `words`, it can be made again from here: `unsettled` lists the ones no page is sending, and the
 *   screen that shows where they go (the thread, the list) sends them again once the server's answer says they aren't
 *   there yet (`forgetLanded` forgets the ones that are).
 * - `back`: no answer came, and its words went back where they were typed (`keepBack`; `waiting` while that place was
 *   busy). They are the person's again: never sent from here, only when the person sends them.
 * - The same thing made again (the same `what`: the place and the words) while one is kept and not being sent here
 *   goes under its id: the same words sent from the box they came back to, or typed again because they looked lost.
 *   Not when the screen shows that the kept one has become something else since (`stillSame`: the line was ticked off,
 *   the comment has other words): the server would answer with that older thing, and what was made now would be lost.
 */
const STORE = "spaghetti:kept-ids";
/**
 * A send whose words are in its box (back) or that has no words (a weighing) is forgotten a day after it was sent: its
 * words, if any, stay in the box, and the same words sent after that are something new. A send that holds the only
 * copy of its words (still to be sent, or waiting for its box) or a delete still to be made is never forgotten for its
 * age: the next answer of its thread or list settles it.
 */
const KEEP_MS = 24 * 60 * 60 * 1000;

export interface Kept {
  /** What it is (`comment:<item>:<words>`, `shopping:<name>`): the same `what` made again is the same thing. */
  what: string;
  /** When it was first sent, or when its words went back into their box (their day there starts then). */
  at: number;
  /** What was typed: a send kept with words can be made again from here. */
  words?: string;
  /** Who sent it. */
  by?: string;
  /** Its words came from a box (the message box, the add field) and go back there if it can't be sent. */
  box?: boolean;
  back?: boolean;
  /** Back, but its box held something else: the words wait here until the box is free. */
  waiting?: boolean;
  /** Taken away here while no answer had come: if it landed, it is deleted, never sent again. */
  deleted?: boolean;
  /** Its words were edited here before any answer came: the server may have the first ones (see comments.ts). */
  edited?: boolean;
}
export type KeptSend = Kept & { id: string };
type Store = Record<string, Kept>;

/** Where localStorage is blocked or full, the sends are kept in memory: the page still settles each one once. */
let memory: Store = {};
let stored = true;

function read(): Store {
  if (!stored) return { ...memory };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? "{}") as Record<string, Kept | { id: string; at: number }>;
    const kept: Store = {};
    for (const [key, entry] of Object.entries(raw)) {
      // The first version kept one id per `what`: { [what]: { id, at, back } }.
      if ("id" in entry && typeof entry.id === "string") kept[entry.id] = { ...(entry as unknown as Kept), what: key };
      else kept[key] = entry as unknown as Kept;
    }
    for (const entry of Object.values(kept)) delete (entry as { id?: string }).id;
    return kept;
  } catch {
    return { ...memory };
  }
}

/** Holds the only copy of its words (still to be sent, or waiting for its box) or a delete still to make. */
const lasting = (entry: Kept) =>
  entry.deleted || (entry.words !== undefined && (!entry.back || entry.waiting === true));

/** Sent more than a day ago. */
export const isOld = (send: Pick<Kept, "at">) => Date.now() - send.at > KEEP_MS;

function write(kept: Store) {
  const now = Date.now();
  for (const [id, entry] of Object.entries(kept)) if (!lasting(entry) && now - entry.at > KEEP_MS) delete kept[id];
  memory = kept;
  if (stored) {
    try {
      if (Object.keys(kept).length) localStorage.setItem(STORE, JSON.stringify(kept));
      else localStorage.removeItem(STORE);
    } catch {
      // Private mode or storage full: from now on the sends live as long as the page.
      stored = false;
    }
  }
  for (const listener of listeners) listener();
}

const listeners = new Set<() => void>();
/** Calls `listener` whenever what is kept changes, here or (as the browser says so) in another tab. */
export function subscribeKept(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => event.key === STORE && listener();
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** The words of the oldest send of this person's whose `what` starts with `prefix` that wait for their box to be free. */
export function waitingWords(prefix: string, me: string | undefined): string {
  if (!me) return "";
  const [next] = Object.values(read())
    .filter((send) => send.what.startsWith(prefix) && send.waiting && send.words !== undefined && send.by === me)
    .sort((a, b) => a.at - b.at);
  return next?.words ?? "";
}

/** Ids being sent from this page right now. */
const sending = new Set<string>();

/**
 * The id to make `what` under: a kept one of the same `what` by the same person that no send here holds (the words
 * came back, or looked lost), or a new one. It is kept, with `words` to make it again, until `sentId`.
 * `stillSame` says whether a kept one, as the screen shows it now, is still what is being made.
 */
export const keptId = (what: string, send?: Pick<Kept, "words" | "by" | "box">, stillSame?: (id: string) => boolean) =>
  takeId(what, send, stillSame).id;

/**
 * `keptId`, with what was kept under the id if it is a kept one (`before`). Only the server knows what a kept one is by
 * now (the other person may have changed it): its answer to one sent again may be something else than what was asked.
 */
export function takeId(
  what: string,
  send: Pick<Kept, "words" | "by" | "box"> = {},
  stillSame: (id: string) => boolean = () => true,
): { id: string; before?: Kept } {
  const kept = read();
  const now = Date.now();
  const before = Object.entries(kept).find(
    ([id, entry]) =>
      entry.what === what &&
      // (The first version kept no author.)
      (entry.by === undefined || entry.by === send.by) &&
      !entry.deleted &&
      !sending.has(id) &&
      (lasting(entry) || now - entry.at <= KEEP_MS) &&
      stillSame(id),
  );
  const id = before?.[0] ?? crypto.randomUUID();
  const { back: _back, waiting: _waiting, ...rest } = before?.[1] ?? { what, at: now };
  kept[id] = { ...rest, ...send };
  write(kept);
  sending.add(id);
  return { id, before: before?.[1] };
}

/** Makes a kept send this page's to send again (`unsettled` listed it). False when this page sends it already. */
export function claim(id: string): boolean {
  if (sending.has(id) || !read()[id]) return false;
  sending.add(id);
  return true;
}

/**
 * The send under `id` is over. `answered`: the server answered it (done or refused), and it is forgotten; what was kept
 * is returned, or nothing if another page settled it first. Otherwise (no answer) it stays kept, and is returned.
 */
export function sentId(id: string, answered: boolean): KeptSend | undefined {
  sending.delete(id);
  const kept = read();
  const entry = kept[id];
  if (!entry) return undefined;
  if (answered) {
    delete kept[id];
    write(kept);
  }
  return { ...entry, id };
}

/** What is kept for the send under `id`, if it is still unsettled. */
export function keptSend(id: string): KeptSend | undefined {
  const entry = read()[id];
  return entry && { ...entry, id };
}

/** Changes what is kept for a send (its words were edited, it was deleted or undeleted, its box took it). */
export function updateKept(id: string, change: Partial<Kept>) {
  const kept = read();
  const entry = kept[id];
  if (!entry) return;
  kept[id] = { ...entry, ...change };
  write(kept);
}

/**
 * No answer came, and the words went back where they were typed (`waiting`: they wait to go there). False when
 * another page settled it first: then they must not go back.
 */
export function keepBack(id: string, change: Partial<Kept> = {}): boolean {
  const kept = read();
  const entry = kept[id];
  if (!entry) return false;
  kept[id] = { ...entry, ...change, back: true };
  write(kept);
  return true;
}

/** The kept sends of things whose `what` starts with `prefix` that no send here holds. */
export function unsettled(prefix: string): KeptSend[] {
  return Object.entries(read())
    .filter(([id, entry]) => entry.what.startsWith(prefix) && !sending.has(id))
    .map(([id, entry]) => ({ ...entry, id }));
}

/**
 * The server's list or thread holds these ids: whatever was kept under them landed, and the next one of the same
 * words is something new. Returns what was kept for each (a deleted one isn't forgotten: it still has to go).
 */
export function forgetLanded(ids: Iterable<string>): KeptSend[] {
  const kept = read();
  const landed = new Set(ids);
  const forgotten = Object.entries(kept)
    .filter(([id, entry]) => landed.has(id) && !sending.has(id) && !entry.deleted)
    .map(([id, entry]) => ({ ...entry, id }));
  if (!forgotten.length) return [];
  for (const { id } of forgotten) delete kept[id];
  write(kept);
  return forgotten;
}
