import type { Item, ItemResponse } from "@shared/api";
import { movedText, withMoved, withoutMoved } from "@shared/move";
import { toast } from "@/components/ui/Toast";
import { ApiError, api, notifyReplay } from "./api";

/**
 * The idea this device was still sending was moved into a build by the other person (decision 0084): the words typed on
 * it since go after the note, as a move adds them. Returns the build as it is now. Words already at the end of the note
 * (an earlier try's PATCH landed and its answer was lost) are not added twice; a refusal (the note would be too long)
 * says so; anything else throws, and the create is tried again.
 */
export async function addTypedWords(build: Item, words: { title: string | null; note: string }): Promise<Item> {
  const added = movedText(words);
  if (!added) return build;
  if (withoutMoved(build.note, added) !== build.note) return build;
  try {
    const { item } = await api<ItemResponse>(`/items/${build.id}`, {
      method: "PATCH",
      json: { note: withMoved(build.note, added) },
    });
    toast.message(
      "Your idea was tidied into a build",
      `Your latest words are in the note of ${item.title || "the build"}.`,
    );
    return item;
  } catch (error) {
    if (!(error instanceof ApiError && error.status < 500)) throw error;
    toast.error("Your latest words weren't saved", "The idea was moved into a build whose note is too long for them.");
    return build;
  }
}

/** What the outbox does when its create is answered with the build the idea was moved into. */
export function followIdea(
  build: Item,
  current: { title: string | null; note: string } | undefined,
  first: { title: string | null; note: string },
): Promise<Item> {
  notifyReplay();
  return addTypedWords(build, {
    title: current && current.title !== first.title ? current.title : null,
    note: current && current.note !== first.note ? current.note : "",
  });
}
