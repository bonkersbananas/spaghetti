import type { Item, ItemResponse } from "@shared/api";
import { movedText } from "@shared/move";
import { toast } from "@/components/ui/Toast";
import { ApiError, api, notifyReplay } from "./api";

/**
 * The idea this device was still sending was moved into a build by the other person (decision 0084): the words typed on
 * it since go after the build's note, once (the server marks the move: a try whose answer was lost makes no second copy,
 * and later words replace the earlier ones). Returns the build as it is now. A note too long for them, or a refusal
 * that no try will change (400, 403), says so and shows the words, so that they can be put where they belong; anything
 * else throws, and the create is tried again.
 */
export async function addTypedWords(
  ideaId: string,
  build: Item,
  words: { title: string | null; note: string },
  from: { title: string | null; note: string },
  /** Keeps words that can't go into the build's note whole somewhere else (the outbox makes them an idea of their own). */
  keep?: (words: { title: string | null; note: string }) => Promise<void>,
): Promise<Item> {
  const typed = movedText(words);
  if (!typed) return build;
  try {
    const { item } = await api<ItemResponse>(`/items/${ideaId}/moved-words`, {
      method: "POST",
      json: { ...words, from },
    });
    toast.message(
      "Your idea was tidied into a build",
      `Your latest words are in the note of ${item.title || "the build"}.`,
    );
    return item;
  } catch (error) {
    const tooLong = error instanceof ApiError && error.status === 409 && error.code === "too_long";
    if (!(tooLong || (error instanceof ApiError && (error.status === 400 || error.status === 403)))) throw error;
    if (keep) {
      // Kept whole as a new idea, rather than shown in part: nothing typed is lost.
      await keep(words);
      toast.message(
        "Your latest words are in a new idea",
        tooLong
          ? `Your idea was tidied into ${build.title || "a build"}, whose note is too long to take them.`
          : `Your idea was tidied into ${build.title || "a build"}, whose note couldn't take them.`,
      );
      return build;
    }
    toast.error(
      "Your latest words weren't saved",
      tooLong
        ? `The idea was moved into a build whose note is too long for them: ${typed.slice(0, 300)}`
        : `They couldn't be added to the build's note: ${typed.slice(0, 300)}`,
    );
    return build;
  }
}

/** What the outbox does when its create is answered with the build the idea was moved into. */
export function followIdea(
  ideaId: string,
  build: Item,
  current: { title: string | null; note: string } | undefined,
  first: { title: string | null; note: string },
  keep?: (words: { title: string | null; note: string }) => Promise<void>,
): Promise<Item> {
  notifyReplay();
  return addTypedWords(
    ideaId,
    build,
    {
      title: current && current.title !== first.title ? current.title : null,
      note: current && current.note !== first.note ? current.note : "",
    },
    first,
    keep,
  );
}

/**
 * The id of the idea that keeps an idea's words its build couldn't take: the same on every try (a UUID v8 from the
 * idea's own id), so a try made again finds it rather than making a second one.
 */
export async function keptWordsId(ideaId: string) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${ideaId}:kept-words`)));
  hash[6] = ((hash[6] ?? 0) & 0x0f) | 0x80;
  hash[8] = ((hash[8] ?? 0) & 0x3f) | 0x80;
  const hex = [...hash.slice(0, 16)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
