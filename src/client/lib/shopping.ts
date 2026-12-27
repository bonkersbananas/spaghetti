import type { ShoppingItem, ShoppingItemResponse, ShoppingItemsResponse } from "@shared/api";
import { parseEntry, shoppingName, splitShopping, tidyPageTitle } from "@shared/shopping";
import { type QueryClient, queryOptions, useQuery } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api, wasAnswered } from "./api";
import { boxes } from "./box";
import { featuresQuery } from "./drafts";
import {
  claim,
  forgetLanded,
  isOld,
  type KeptSend,
  keepBack,
  keptSend,
  sentId,
  subscribeKept,
  takeId,
  unsettled,
  updateKept,
  waitingWords,
} from "./kept-ids";
import { putBack, takeWaiting } from "./put-back";
import { linkPreviewQuery, sessionQuery } from "./queries";
import { canEdit } from "./read-only";
import { keepUnsent, unsent } from "./unsent";

/** The shopping list: what's still to buy in its order, then what was bought, the latest first. */
export const shoppingQuery = queryOptions({
  queryKey: ["shopping"] as const,
  queryFn: async ({ client }) => {
    // An add answered from now on may be missing from this read of the list: it was read before the add landed.
    const asked = answers;
    const { shoppingItems } = await api<ShoppingItemsResponse>("/shopping-items");
    const ids = new Set(shoppingItems.map((item) => item.id));
    // Adds no page here is making (a page went before their answer came, docs/decisions/0083): the list says whether
    // they landed. One taken off meanwhile goes now if it did; one that didn't land is sent again under its id.
    const gone = new Set<string>();
    // Only the person who wrote them sends them (a shared device: whoever is signed in now may be the other one).
    const me = client.getQueryData(sessionQuery.queryKey)?.id;
    for (const send of unsettled("shopping:").filter((kept) => kept.by === me)) {
      if (send.deleted) {
        // Taken off on this page, its delete on its way: hidden, and never deleted a second time.
        if (deletingHere.has(send.id)) gone.add(send.id);
        // Not there: never landed, unless a page's add of it is still on its way. A day on, it surely isn't.
        else if (!ids.has(send.id)) {
          if (isOld(send)) sentId(send.id, true);
        } else if (claim(send.id)) {
          gone.add(send.id);
          void deleteKept(send.id);
        }
      } else if (!send.back && !ids.has(send.id) && send.words !== undefined && claim(send.id)) {
        void sendAdd(client, send, newLinePosition(shoppingItems));
      }
    }
    // Landed ones are settled, and the same line added later is a new thing. A line that went back into the field
    // comes out again, since the list has it now (as it went back: a line changed since is the person's).
    for (const send of forgetLanded(ids)) {
      if (send.back && send.box && send.words !== undefined && field.read(FIELD).trim() === send.words.trim()) {
        field.set(FIELD, "");
      }
    }
    // The field may be free now: a line waiting behind comes in.
    takeWaitingLine(me);
    // An add answered while the list was on its way: the server has it, this read of the list may not. The row here
    // (the server's copy) stays.
    const here = client.getQueryData<ShoppingItem[]>(["shopping"]) ?? [];
    const landed = here.filter((item) => (answeredAt.get(item.id) ?? 0) > asked && !ids.has(item.id));
    // Answered before the list was asked for: the server's list has them, or they have gone since.
    for (const [id, at] of answeredAt) if (at <= asked) answeredAt.delete(id);
    // Adds still on their way stay on the list until their own answer comes, on top (the latest first), as the server
    // will put them.
    let top = newLinePosition([...shoppingItems, ...landed]);
    const unsent = [...unsentLines.values()]
      .filter((item) => !ids.has(item.id))
      .map((item) => {
        const position = top--;
        if (placedAt.has(item.id)) placedAt.set(item.id, position);
        return { ...item, position };
      });
    return [...unsent, ...landed, ...shoppingItems.filter((item) => !gone.has(item.id))];
  },
  staleTime: 30_000,
});

export function useShopping() {
  const query = useQuery(shoppingQuery);
  return { ...query, ...splitShopping(query.data ?? []) };
}

function patchList(queryClient: QueryClient, change: (items: ShoppingItem[]) => ShoppingItem[]) {
  queryClient.setQueryData<ShoppingItem[]>(shoppingQuery.queryKey, (items) => (items ? change(items) : items));
}

/** How many times each thing was changed here: an answer to an older change mustn't overwrite a newer one. */
const edits = new Map<string, number>();

const patchOne = (queryClient: QueryClient, id: string, change: (item: ShoppingItem) => ShoppingItem) => {
  edits.set(id, (edits.get(id) ?? 0) + 1);
  patchList(queryClient, (items) => items.map((item) => (item.id === id ? change(item) : item)));
};

/** What the server works out itself (the shop's picture, prices): safe to take from any answer. */
const serverOwn = (saved: ShoppingItem) => ({
  picture: saved.picture,
  prices: saved.prices,
  pricesTriedAt: saved.pricesTriedAt,
  suggestion: saved.suggestion,
  suggestState: saved.suggestState,
  spoolId: saved.spoolId,
});

/**
 * Keeps the server's answer to a change made at `edit` (what `edits` said right after it was shown). If the thing was
 * changed again since, that newer change stays and only what the server works out is taken.
 */
const keepServer = (queryClient: QueryClient, saved: ShoppingItem, edit?: number) =>
  patchList(queryClient, (items) =>
    items.map((item) => {
      if (item.id !== saved.id) return item;
      return edit !== undefined && edits.get(saved.id) === edit ? saved : { ...item, ...serverOwn(saved) };
    }),
  );

/** Adds still on their way to the server: an order waits for them, or it would name a thing the server doesn't have yet. */
const adding = new Map<string, Promise<unknown>>();
/** Waits for the adds of these things only: a thing the server already has goes out at once. */
const afterAdd = (...ids: string[]) => Promise.all(ids.map((id) => adding.get(id)));
/** The newest order sent: an older one's answer doesn't move rows. */
let latestOrder = 0;

const topPosition = (items: ShoppingItem[]) =>
  Math.min(1, ...items.filter((item) => item.boughtAt === null).map((item) => item.position)) - 1;

/**
 * Where the server puts a new line: one before the smallest place in use, bought things too (routes/shopping-items.ts).
 * The same rule here, so a line keeps its place when the server's copy comes back.
 */
const newLinePosition = (items: ShoppingItem[]) =>
  items.length ? Math.min(...items.map((item) => item.position)) - 1 : 0;

/**
 * The place each add on its way was given here. A line added before the list had come has no real place yet (the top
 * of an empty list): unless it was moved meanwhile, it takes the place the list or the server's answer gives it.
 */
const placedAt = new Map<string, number>();

/** Adds answered so far, and when (by count): a read of the list asked for before an add's answer may not have it. */
let answers = 0;
const answeredAt = new Map<string, number>();

// --- the add field: what is typed into it is kept on the device (a reload, a killed page) ---------

const FIELD = "shopping-add";
const field = boxes({
  key: (name) => `spaghetti:unsent:${name}`,
  load: (name) => unsent<string>(name) ?? "",
  save: (name, text) => keepUnsent(name, text || undefined),
});

/** The list's add field: its words and their setter, shared by every screen showing it. */
export const useAddField = () => field.use(FIELD);

/**
 * The add field took or lost the focus. Left, it takes a line that couldn't be added and waited for it (the field held
 * other words, or someone was typing in it then): never while it has the focus. Only the signed-in person's lines.
 */
export function addFieldFocus(focused: boolean, me: string | undefined) {
  field.focus(FIELD, focused);
  if (!focused) takeWaitingLine(me);
}

/** The words of a line that couldn't be added and waits for the field (it is busy): shown beside it, so they aren't lost to sight. */
export function useWaitingLine(me: string | undefined): string {
  return useSyncExternalStore(
    subscribeKept,
    () => waitingWords("shopping:", me),
    () => "",
  );
}

/** A line that waits for the field goes into it, if it is empty and not focused: when it opens, or is left. */
export const takeWaitingLine = (me: string | undefined) => takeWaiting(field, FIELD, "shopping:", me);

type Line = Pick<ShoppingItem, "name" | "link" | "priceLink">;
/**
 * Whether a line already has all that is typed now: its name and its links. (A bare link's row may have its page's name
 * by now, and a named one a link found since: those take nothing away from what is typed.)
 */
const holds = (line: Line, typed: Line) =>
  (!typed.name || sameWords(line.name, typed.name)) &&
  (!typed.link || line.link === typed.link) &&
  (!typed.priceLink || line.priceLink === typed.priceLink);

/** Lines taken off on this page whose delete hasn't been answered: a fetch of the list never deletes them again. */
const deletingHere = new Set<string>();

/** Adds on their way to the server, as they are on the list here: see shoppingQuery. */
const unsentLines = new Map<string, ShoppingItem>();

/**
 * Adds a line typed or pasted into the list (words, a shop link, a Prisjakt link): it shows at the top at once and
 * the server's copy replaces it. A thing added with only a link names itself from its page's title once it's read.
 * From the add field (`fromField`), a line that can't be added goes back into it; from elsewhere (the Pantry's button)
 * it is simply not on the list, and the same tap again is the same add.
 */
export async function addToShopping(
  queryClient: QueryClient,
  text: string,
  userId: string,
  fromField = false,
): Promise<boolean> {
  const words = text.trim();
  const entry = parseEntry(words);
  if (!entry.name && !entry.link && !entry.priceLink) return false;
  // Kept on the device until an answer comes. The same line added again while an earlier add of it is unsettled (it
  // came back, or its page went and it looked lost) goes under its id: the server may have it already. A line the list
  // shows ticked off (from the device's copy, before the server's list has come) or renamed isn't that line any more:
  // under its id the server would answer with it, and the new line would be nowhere.
  const what = `shopping:${shoppingName(entry) ?? words}`.toLowerCase();
  const before = queryClient.getQueryData<ShoppingItem[]>(shoppingQuery.queryKey) ?? [];
  const { id, before: sentBefore } = takeId(what, { words, by: userId, box: fromField }, (kept) => {
    // Ticked off as its page went, after the copy of the list was kept: only the kept tick says so.
    if (tickOf(kept)?.bought) return false;
    // The first send may be what the server has, and the row what it was made into since: both must hold this line.
    const first = keptSend(kept)?.words;
    if (first !== undefined && !holds(parseEntry(first), entry)) return false;
    const row = before.find((item) => item.id === kept);
    return !row || (row.boughtAt === null && !waitingTicks.has(kept) && holds(row, entry));
  });
  const send = { id, what, words, by: userId, box: fromField, at: Date.now() };
  return sendAdd(queryClient, send, newLinePosition(before), sentBefore ? "again" : "new");
}

/** Takes a line taken off the list here, whose page went before its add was answered, off the server's list too. */
async function deleteKept(id: string) {
  try {
    await api(`/shopping-items/${id}`, { method: "DELETE" });
    sentId(id, true);
  } catch (error) {
    sentId(id, wasAnswered(error));
  }
}

/** The latest add's answer (or its failure), which the next add waits for before it is sent. */
let addsInFlight: Promise<void> = Promise.resolve();

/**
 * Sends an add under its id. `byPerson`: the person added it just now, not a page that went: as something `new`, or
 * `again` under the id of an earlier send. Then an answer saying that id's line was taken off the list, or is something
 * else by now (bought, renamed), is a new line asked for.
 */
async function sendAdd(
  queryClient: QueryClient,
  send: KeptSend,
  position: number,
  byPerson?: "new" | "again",
): Promise<boolean> {
  const { id } = send;
  const words = send.words ?? "";
  const entry = parseEntry(words);
  const optimistic: ShoppingItem = {
    id,
    ...entry,
    picture: null,
    prices: null,
    suggestion: null,
    suggestState: null,
    pricesTriedAt: null,
    position,
    // Ticked off before it ever got there: it comes back ticked off, and the tick goes after it.
    ...(!byPerson && tickOf(id)?.bought
      ? { boughtAt: Date.now(), boughtBy: send.by ?? null }
      : { boughtAt: null, boughtBy: null }),
    spoolId: null,
    createdBy: send.by ?? "",
    createdVia: null,
    createdAt: send.at,
    updatedAt: send.at,
  };
  const edit = edits.get(id);
  unsentLines.set(id, optimistic);
  placedAt.set(id, position);
  queryClient.setQueryData<ShoppingItem[]>(shoppingQuery.queryKey, (items) =>
    items?.some((item) => item.id === id) ? items : [optimistic, ...(items ?? [])],
  );
  // One add at a time, in the order they were made: the server puts each new line on top of what it has by then, so
  // adds that arrive out of order (a slow first one) would show another order after a reload than the person saw.
  const sending = addsInFlight.then(() =>
    api<ShoppingItemResponse>("/shopping-items", {
      method: "POST",
      json: {
        id,
        ...(entry.name && { name: entry.name }),
        ...(entry.link && { link: entry.link }),
        ...(entry.priceLink && { priceLink: entry.priceLink }),
      },
    }),
  );
  addsInFlight = sending.then(
    () => undefined,
    () => undefined,
  );
  const settled = sending.catch(() => undefined);
  adding.set(id, settled);
  void settled.finally(() => {
    adding.delete(id);
    unsentLines.delete(id);
  });
  try {
    const { shoppingItem } = await sending;
    // Taken off here meanwhile: kept until its delete is answered, so a page that goes first still deletes it.
    const kept = sentId(id, !keptSend(id)?.deleted);
    // It had gone back into the field meanwhile (another page gave up on it): it comes out again.
    if (kept?.back && kept.box && field.read(FIELD).trim() === words) {
      field.set(FIELD, "");
      takeWaitingLine(send.by);
    }
    // The server's copy, in the place the row has here: it may have been moved while it was being saved. A tick made
    // meanwhile stays too (the server has it bought only once its own tick follows the add): taking the new thing's
    // open state would put a bought row back on the list, and close what was opened from it ("Add to pantry").
    // Words changed meanwhile (a rename, a pasted link) stay too: the server's copy still has the first ones.
    // The place: the row's own if it was moved here meanwhile, else the server's (they differ when the line was added
    // before the list had come, or the list here was behind the server's).
    const placed = placedAt.get(id);
    placedAt.delete(id);
    answeredAt.set(id, ++answers);
    // It had landed, and is something else by now (the other person bought or renamed it): the list shows that, and the
    // line typed now is a new one. Changed here since it was typed, it is what the person made of it.
    const unchanged = !!kept && !kept.deleted && edits.get(id) === edit;
    if (
      byPerson === "again" &&
      send.by &&
      unchanged &&
      (shoppingItem.boughtAt !== null || !holds(shoppingItem, entry))
    ) {
      patchList(queryClient, (items) => items.map((item) => (item.id === id ? shoppingItem : item)));
      return addToShopping(queryClient, words, send.by, !!send.box);
    }
    patchList(queryClient, (items) =>
      items.map((item) => {
        if (item.id !== id) return item;
        const position = item.position === placed ? shoppingItem.position : item.position;
        if (edits.has(id)) return { ...item, ...serverOwn(shoppingItem), position, updatedAt: shoppingItem.updatedAt };
        return { ...shoppingItem, position, boughtAt: item.boughtAt, boughtBy: item.boughtBy };
      }),
    );
    if (!entry.name) void nameFromPage(queryClient, shoppingItem);
    if (!byPerson) sendKeptTick(queryClient, shoppingItem, send.by ?? null);
    return true;
  } catch (error) {
    placedAt.delete(id);
    patchList(queryClient, (items) => items.filter((item) => item.id !== id));
    const answered = wasAnswered(error);
    // A line from the field stays kept until the person adds it again: it may wait for the field to be free.
    const kept = sentId(id, answered && !send.box);
    // Another page had the answer first (it sent it too): the list says how it ended.
    if (!kept) {
      void queryClient.invalidateQueries({ queryKey: shoppingQuery.queryKey });
      return false;
    }
    // It landed and was taken off the list since (on another page or device). Added again by the person, the line is
    // asked for again: a new one. Added again for a page that went, it is settled: taken off.
    if (answered && (error as ApiError).code === "deleted") {
      sentId(id, true);
      return byPerson && !kept.deleted && send.by ? addToShopping(queryClient, words, send.by, !!send.box) : false;
    }
    // Taken off here; or another page that sent it too gave up first, and the line is back already.
    if (kept.deleted || kept.back) return false;
    // Back into the field if it is empty and nobody is typing in it; otherwise the line waits until the field is left
    // (takeWaitingLine): it never joins words being typed.
    if (send.box) putBack(field, FIELD, id, words);
    if (!send.box && !answered) keepBack(id);
    // Words waiting for a busy field are said under the field itself (AddToList), not repeated here.
    couldnt(error, "Couldn't add that", error instanceof ApiError ? error.message : "Try again in a moment.");
    return false;
  }
}

/**
 * Puts the lines on the list that aren't there already (the same words, whatever the case), most urgent first, so the
 * first one asked for ends on top. Resolves with how many it added.
 */
export async function addSpoolsToShopping(queryClient: QueryClient, names: string[], userId: string): Promise<number> {
  if (!canEdit()) return 0;
  let added = 0;
  for (const name of [...names].reverse()) {
    const onList = (queryClient.getQueryData<ShoppingItem[]>(shoppingQuery.queryKey) ?? []).some(
      (item) => item.boughtAt === null && sameWords(item.name, name),
    );
    if (!onList && (await addToShopping(queryClient, name, userId))) added += 1;
  }
  return added;
}

/** Whether two lines say the same: case and spacing don't count. */
export const sameWords = (a: string, b: string) =>
  a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/** A thing added with only a link takes its page's title as its name (without the shop's name after it). */
async function nameFromPage(queryClient: QueryClient, item: ShoppingItem) {
  const url = item.link ?? item.priceLink;
  if (!url) return;
  try {
    const preview = await queryClient.fetchQuery(linkPreviewQuery(url));
    const name = preview.title ? tidyPageTitle(preview.title, preview.site).slice(0, 120) : "";
    const current = queryClient.getQueryData<ShoppingItem[]>(shoppingQuery.queryKey)?.find((i) => i.id === item.id);
    if (!name || !current || current.name) return;
    await updateShopping(queryClient, item.id, { name });
  } catch {
    // No title to be had: the row keeps showing the address.
  }
}

type Changes = Partial<Pick<ShoppingItem, "name" | "link" | "priceLink">>;

/** Renames a thing or changes its links. Resolves once the server has it (autosave shows "Saved"). */
export async function updateShopping(queryClient: QueryClient, id: string, changes: Changes) {
  patchOne(queryClient, id, (item) => ({
    ...item,
    ...changes,
    // A new Prisjakt page means new prices, as the server does it; a new shop page drops the shop's picture.
    ...(changes.priceLink !== undefined && { prices: null, pricesTriedAt: null, suggestion: null, suggestState: null }),
    ...(((changes.priceLink !== undefined && item.picture?.source === "prisjakt") ||
      (changes.link !== undefined && item.picture?.source === "shop")) && { picture: null }),
  }));
  const edit = edits.get(id) ?? 0;
  // A thing still being added isn't on the server yet: the change follows the add, or it would answer "not found".
  await afterAdd(id);
  const { shoppingItem } = await api<ShoppingItemResponse>(`/shopping-items/${id}`, {
    method: "PATCH",
    json: changes,
  });
  keepServer(queryClient, shoppingItem, edit);
}

const TICKS = "shopping-ticks";

/** A kept tick: what it set, and the key it went with (older versions kept only the boolean). */
type KeptTick = boolean | { bought: boolean; key: string };
const keptTicks = () => unsent<Record<string, KeptTick>>(TICKS) ?? {};

/**
 * Ticks that wait for their thing to be added, by id, kept on the device until sent (`undefined` forgets one), with
 * the key they went with: sent again after a reload, a tick that had landed is answered from memory and doesn't
 * undo the other person's newer change.
 */
function keepTick(id: string, tick: { bought: boolean; key: string } | undefined) {
  const ticks = { ...keptTicks() };
  if (tick === undefined) delete ticks[id];
  else ticks[id] = tick;
  keepUnsent(TICKS, Object.keys(ticks).length ? ticks : undefined);
}

/** What a thing's kept tick set, and its key (an older version's has none). */
function tickOf(id: string): { bought: boolean; key?: string } | undefined {
  const tick = keptTicks()[id];
  return typeof tick === "boolean" ? { bought: tick } : tick;
}

/** Sends the tick made of a line before it had landed, now that it has. Not one a call here is still making. */
function sendKeptTick(queryClient: QueryClient, item: ShoppingItem, userId: string | null) {
  const tick = tickOf(item.id);
  if (!tick || latestTick.has(item.id)) return;
  if (tick.bought !== (item.boughtAt !== null)) void setBought(queryClient, item, tick.bought, userId, tick.key);
  else keepTick(item.id, undefined);
}

/** The newest tick made here for each thing, by call: an older call's answer must not forget what a newer one keeps. */
const latestTick = new Map<string, number>();
let tickCalls = 0;

/** Forgets a kept tick once it is answered, unless a later tick of the same thing has replaced it (still on its way). */
function forgetTick(id: string, call: number) {
  if (latestTick.get(id) !== call) return;
  latestTick.delete(id);
  keepTick(id, undefined);
}

/**
 * Sends the ticks a closed page left waiting for their thing's add (see setBought), once the list is fresh from the
 * server: the add has landed by then, or the thing is gone and its tick is dropped.
 */
export function replayTicks(queryClient: QueryClient, items: ShoppingItem[], userId: string | null) {
  for (const id of Object.keys(keptTicks())) {
    // A line being added again for a page that went: its tick follows it (sendAdd).
    if (adding.has(id)) continue;
    const item = items.find((candidate) => candidate.id === id);
    if (item) sendKeptTick(queryClient, item, userId);
    else keepTick(id, undefined);
  }
}

/** Things ticked off whose tick waits its short pause (ShoppingRow): bought for the person, not yet in the list here. */
const waitingTicks = new Set<string>();

/** A row's tick waits its pause (`on`), or was sent or taken back. */
export function tickWaits(id: string, on: boolean) {
  if (on) waitingTicks.add(id);
  else waitingTicks.delete(id);
}

/** Ticks a thing off (bought) or puts it back on the list, at once. Back on the list goes to the top. */
export async function setBought(
  queryClient: QueryClient,
  item: ShoppingItem,
  bought: boolean,
  userId: string | null,
  /** A kept tick's own key, when it is that tick sent again (replayTicks); a tap is always a new one. */
  sentBefore?: string,
) {
  if (!canEdit() || bought === (item.boughtAt !== null)) return;
  const before = queryClient.getQueryData<ShoppingItem[]>(shoppingQuery.queryKey);
  const position = bought ? item.position : topPosition(before ?? []);
  patchOne(queryClient, item.id, (current) => ({
    ...current,
    boughtAt: bought ? Date.now() : null,
    boughtBy: bought ? userId : null,
    position,
  }));
  const edit = edits.get(item.id) ?? 0;
  const call = ++tickCalls;
  try {
    // A thing still being added isn't on the server yet: its tick follows the add, or it would answer "not found".
    // The page may go before the add is answered (a reload): the tick is kept on this device then, and sent on the
    // next visit to the list (replayTicks).
    // The tick is kept on this device until the server has answered it, always: a request started as the page goes can be
    // dropped by the browser before it is sent, and the next visit sends it (replayTicks).
    const key = sentBefore ?? crypto.randomUUID();
    latestTick.set(item.id, call);
    keepTick(item.id, { bought, key });
    if (adding.has(item.id)) await afterAdd(item.id);
    let replayed = false;
    const send = (idempotencyKey: string) =>
      api<ShoppingItemResponse>(`/shopping-items/${item.id}`, {
        method: "PATCH",
        json: { bought },
        idempotencyKey,
        onReplayed: () => {
          replayed = true;
        },
      });
    const answer = await send(key).catch(async (error) => {
      if (!(error instanceof ApiError && error.status === 404)) throw error;
      // The list sent it again meanwhile: the tick goes after it. (Under a new key: the old one holds the refusal.)
      const again = crypto.randomUUID();
      if (adding.has(item.id) || answeredAt.has(item.id)) {
        const newest = () => latestTick.get(item.id) === call;
        if (newest()) keepTick(item.id, { bought, key: again });
        await afterAdd(item.id);
        // Ticked the other way meanwhile: that newer tick is the one that counts.
        return newest() ? send(again) : undefined;
      }
      const unsent = keptSend(item.id);
      if (!unsent || unsent.deleted) throw error;
      // A line a page left before it was ever sent, ticked off on the device's copy of the list: the list's answer sends
      // it (shoppingQuery), and the tick, still kept, goes after it (sendAdd).
      if (latestTick.get(item.id) === call) {
        latestTick.delete(item.id);
        keepTick(item.id, { bought, key: again });
      }
      return undefined;
    });
    if (!answer) return;
    const { shoppingItem } = answer;
    forgetTick(item.id, call);
    // Done before: the answer is as of then, and the other person may have changed it since. The list is fetched.
    if (replayed) void queryClient.invalidateQueries({ queryKey: shoppingQuery.queryKey });
    else keepServer(queryClient, shoppingItem, edit);
  } catch (error) {
    forgetTick(item.id, call);
    // Only this tick is undone: other things changed meanwhile stay as they are.
    const was = before?.find((i) => i.id === item.id);
    if (was)
      patchOne(queryClient, item.id, (current) => ({
        ...current,
        boughtAt: was.boughtAt,
        boughtBy: was.boughtBy,
        position: was.position,
      }));
    couldnt(error, "Couldn't save that", "It's back the way it was. Try again in a moment.");
  }
}

/** Sets the order of what's still to buy (every id, first to last), at once. */
export async function reorderShopping(queryClient: QueryClient, ids: string[]) {
  if (!canEdit()) return;
  const mine = ++latestOrder;
  const place = new Map(ids.map((id, index) => [id, index + 1]));
  patchList(queryClient, (items) =>
    items.map((item) => (place.has(item.id) ? { ...item, position: place.get(item.id) as number } : item)),
  );
  try {
    await afterAdd(...ids);
    const { shoppingItems } = await api<ShoppingItemsResponse>("/shopping-items/order", {
      method: "PUT",
      json: { ids },
    });
    // A newer move is on its way: its answer will say where things are.
    if (mine !== latestOrder) return;
    // Only the places of what's still to buy come from the answer; anything added, ticked or edited here meanwhile
    // stays as it is (the other person's changes arrive through the change feed).
    const server = new Map(shoppingItems.map((item) => [item.id, item.position]));
    patchList(queryClient, (items) =>
      items.map((item) =>
        item.boughtAt === null && server.has(item.id) ? { ...item, position: server.get(item.id) as number } : item,
      ),
    );
  } catch (error) {
    // Not a copy from before (it would undo what happened since): the server's list, fetched again.
    void queryClient.invalidateQueries({ queryKey: shoppingQuery.queryKey });
    couldnt(error, "Couldn't save the new order", "It's back the way it was. Try again in a moment.");
  }
}

/** Moves one thing a place up (-1) or down (+1) among what's still to buy. */
export function moveShopping(queryClient: QueryClient, toBuy: ShoppingItem[], id: string, step: -1 | 1) {
  const ids = toBuy.map((item) => item.id);
  const from = ids.indexOf(id);
  const to = from + step;
  if (from < 0 || to < 0 || to >= ids.length) return;
  ids.splice(to, 0, ...ids.splice(from, 1));
  void reorderShopping(queryClient, ids);
}

/**
 * Takes things off the list at once (one from its sheet, or every bought one with "Clear"), with one Undo that puts
 * them all back where they were.
 */
export function removeShopping(queryClient: QueryClient, gone: ShoppingItem[], pageTitle?: string | null) {
  if (!gone.length || !canEdit()) return;
  const ids = new Set(gone.map((item) => item.id));
  patchList(queryClient, (items) => items.filter((item) => !ids.has(item.id)));
  // A thing still being added is deleted after the add lands, or the add would bring it back on the server; kept as
  // taken off meanwhile, so that a page that goes before the add's answer takes it off rather than add it again.
  for (const item of gone) {
    updateKept(item.id, { deleted: true });
    deletingHere.add(item.id);
  }
  const deleted = Promise.all(
    gone.map((item) =>
      afterAdd(item.id)
        .then(() => api(`/shopping-items/${item.id}`, { method: "DELETE" }))
        .then(() => void sentId(item.id, true))
        .catch((error) => {
          if (error instanceof ApiError && error.status === 404) {
            sentId(item.id, true);
            return;
          }
          // Back on the list: an add still unsettled is an add again.
          updateKept(item.id, { deleted: false });
          patchList(queryClient, (items) => [...items.filter((i) => i.id !== item.id), item]);
          couldnt(error, "Couldn't take that off the list", "It's back where it was.");
        })
        .finally(() => deletingHere.delete(item.id)),
    ),
  );
  const [only] = gone;
  toast.undo(gone.length === 1 && only ? "Off the list" : `${gone.length} things cleared`, {
    description: gone.length === 1 && only ? shoppingName(only, pageTitle) : "Everything you'd bought.",
    onUndo: async () => {
      for (const item of gone) updateKept(item.id, { deleted: false });
      await deleted;
      patchList(queryClient, (items) => [...items.filter((item) => !ids.has(item.id)), ...gone]);
      try {
        await Promise.all(gone.map((item) => api(`/shopping-items/${item.id}/restore`, { method: "POST" })));
      } catch (error) {
        couldnt(error, "Couldn't bring that back", "Try again in a moment.");
      }
      void queryClient.invalidateQueries({ queryKey: shoppingQuery.queryKey });
    },
  });
}

/** "Check prices again": the server reads the Prisjakt page now and answers with what it found. */
export async function checkPrices(queryClient: QueryClient, id: string) {
  const { shoppingItem } = await api<ShoppingItemResponse>(`/shopping-items/${id}/check-prices`, { method: "POST" });
  keepServer(queryClient, shoppingItem);
}

/** Claude looks for the Prisjakt page in a search engine's results; the answer is a suggestion to confirm. */
export async function lookForPrisjakt(queryClient: QueryClient, id: string) {
  patchOne(queryClient, id, (item) => ({ ...item, suggestion: null, suggestState: "searching" }));
  try {
    const { shoppingItem } = await api<ShoppingItemResponse>(`/shopping-items/${id}/suggest`, { method: "POST" });
    keepServer(queryClient, shoppingItem);
  } catch (error) {
    await queryClient.invalidateQueries({ queryKey: shoppingQuery.queryKey });
    throw error;
  }
}

/** "Not this one": the suggestion goes at once and isn't suggested again. */
export async function dismissSuggestion(queryClient: QueryClient, id: string) {
  patchOne(queryClient, id, (item) => ({ ...item, suggestion: null, suggestState: "none" }));
  const { shoppingItem } = await api<ShoppingItemResponse>(`/shopping-items/${id}/suggestion/dismiss`, {
    method: "POST",
  });
  keepServer(queryClient, shoppingItem);
}

/** What's still to buy with a Prisjakt page Claude found, waiting for someone to confirm it: "Match prices". */
export function useToMatch(toBuy: ShoppingItem[]): ShoppingItem[] {
  const enabled = usePriceSuggestionsEnabled();
  return enabled ? toBuy.filter((item) => !item.priceLink && item.suggestion && item.suggestState === "found") : [];
}

/**
 * The Undo of a tick: the thing back on the list, and in the place it had (`order`, what was to buy then), not on
 * top, so the list reads as it did before the slip.
 */
export async function untick(queryClient: QueryClient, id: string, order: string[], userId: string | null) {
  const item = queryClient.getQueryData<ShoppingItem[]>(shoppingQuery.queryKey)?.find((i) => i.id === id);
  if (!item || item.boughtAt === null) return;
  await setBought(queryClient, item, false, userId);
  const { toBuy } = splitShopping(queryClient.getQueryData<ShoppingItem[]>(shoppingQuery.queryKey) ?? []);
  const now = toBuy.map((i) => i.id);
  // Added since: still on top. The rest in the order they had.
  const ids = [...now.filter((i) => !order.includes(i)), ...order.filter((i) => now.includes(i))];
  if (ids.join() !== now.join()) await reorderShopping(queryClient, ids);
}

export const usePriceSuggestionsEnabled = () => useQuery(featuresQuery).data?.priceSuggestions === true;

/**
 * A bought thing became this spool ("Add to pantry"): the row says so, for both people. The spool's own save carries
 * the link (see AddSpoolSheet's shoppingItemId), so this only shows the mark and takes it back if the save fails.
 */
export async function keepInPantry(
  queryClient: QueryClient,
  item: ShoppingItem,
  spoolId: string,
  saved?: Promise<boolean>,
) {
  patchOne(queryClient, item.id, (current) => ({ ...current, spoolId }));
  if (saved && !(await saved)) patchOne(queryClient, item.id, (current) => ({ ...current, spoolId: item.spoolId }));
}
