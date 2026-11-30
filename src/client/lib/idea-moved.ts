import type { Item, ItemResponse } from "@shared/api";
import { movedText } from "@shared/move";
import { toast } from "@/components/ui/Toast";
import { ApiError, api, notifyReplay } from "./api";

/**
 * The idea this device was still sending was moved into a build by the other person (decision 0084): the words typed on
 * it since go after the build's note, once (the server marks the move, so a try whose answer was lost, or the other
 * person's own words added since, don't make it twice). Returns the build as it is now. Only a note too long for them
 * is a refusal, and says so; anything else throws, and the create is tried again.
 */
export async function addTypedWords(
  ideaId: string,
  build: Item,
  words: { title: string | null; note: string },
): Promise<Item> {
  if (!movedText(words)) return build;
  try {
    const { item } = await api<ItemResponse>(`/items/${ideaId}/moved-words`, {
      method: "POST",
      json: words,
    });
    toast.message(
      "Your idea was tidied into a build",
      `Your latest words are in the note of ${item.title || "the build"}.`,
    );
    return item;
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 409 && error.code === "too_long")) throw error;
    toast.error("Your latest words weren't saved", "The idea was moved into a build whose note is too long for them.");
    return build;
  }
}

/** What the outbox does when its create is answered with the build the idea was moved into. */
export function followIdea(
  ideaId: string,
  build: Item,
  current: { title: string | null; note: string } | undefined,
  first: { title: string | null; note: string },
): Promise<Item> {
  notifyReplay();
  return addTypedWords(ideaId, build, {
    title: current && current.title !== first.title ? current.title : null,
    note: current && current.note !== first.note ? current.note : "",
  });
}
