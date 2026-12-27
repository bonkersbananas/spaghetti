import { cleanPartName } from "@shared/parts";
import type { QueryClient } from "@tanstack/react-query";
import { useSyncExternalStore } from "react";
import { boxes, withoutWords } from "./box";
import { cachedItem } from "./items";
import { forgetLanded, keptId, sentId, subscribeKept, waitingWords } from "./kept-ids";
import { isTakenOff, saveParts } from "./parts";
import { putBack, takeWaiting } from "./put-back";
import { keepUnsent, unsent } from "./unsent";

/**
 * A build's "New part" field. What is typed in it is kept on the device, and the name of a part that couldn't be saved
 * goes back into it by the shopping field's rule (docs/decisions/0083): only when it is empty and nobody is typing in
 * it, otherwise once it is left. The same name sent again goes under the same id, so a lost answer never makes two.
 */
const field = boxes({
  key: (name) => `spaghetti:unsent:${name}`,
  load: (name) => unsent<string>(name) ?? "",
  save: (name, text) => keepUnsent(name, text || undefined),
});
const fieldOf = (itemId: string) => `part-new:${itemId}`;
const sendsOf = (itemId: string) => `part:${itemId}:`;

/** The field's words and their setter. */
export const usePartField = (itemId: string) => field.use(fieldOf(itemId));

/** The name of a part that couldn't be saved and waits for the field, to say beside it. */
export function useWaitingPart(itemId: string, me: string | undefined): string {
  return useSyncExternalStore(
    subscribeKept,
    () => waitingWords(sendsOf(itemId), me),
    () => "",
  );
}

/** A name that waits for the field goes into it, if it is empty and not focused: when it opens, or is left. */
export const takeWaitingPart = (itemId: string, me: string | undefined) =>
  takeWaiting(field, fieldOf(itemId), sendsOf(itemId), me);

/** The field took or lost the focus. */
export function partFieldFocus(itemId: string, focused: boolean, me: string | undefined) {
  field.focus(fieldOf(itemId), focused);
  if (!focused) takeWaitingPart(itemId, me);
}

/** The build has these parts: a name that went back into the field and turns out to have been saved comes out again. */
export function partsLanded(itemId: string, ids: string[]) {
  for (const send of forgetLanded(ids)) {
    if (send.back && !send.waiting && send.words !== undefined)
      field.set(fieldOf(itemId), withoutWords(field.read(fieldOf(itemId)), send.words));
  }
}

/** Adds the part typed in the field. A failure takes it off the list again and puts its name back. */
export async function addPart(queryClient: QueryClient, itemId: string, typed: string, me: string | undefined) {
  const name = cleanPartName(typed);
  if (!name) return;
  const id = keptId(
    `${sendsOf(itemId)}${name.toLowerCase()}`,
    { by: me, box: true },
    // A part the build shows is there already: the same name again is another one.
    (kept) => !cachedItem(queryClient, itemId)?.parts.some((part) => part.id === kept),
  );
  try {
    await saveParts(queryClient, itemId, [{ id, name, quantity: 1 }]);
    sentId(id, true);
  } catch {
    // saveParts has said so. Another page may have settled it first, and a part taken off meanwhile isn't wanted back.
    const gone = isTakenOff(id);
    if (sentId(id, gone) && !gone) putBack(field, fieldOf(itemId), id, name);
  }
}
