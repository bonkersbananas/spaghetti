import type { Tag, TagResponse } from "@shared/api";
import type { QueryClient } from "@tanstack/react-query";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api } from "./api";
import { isOnline, subscribeConnection } from "./connection";
import { outbox } from "./outbox";
import { rememberedUser } from "./queries";
import { tagsQuery } from "./tag-options";
import { dropWords, unsentWords } from "./unsent-words";

/** How long after a send that failed with the connection there (a 5xx) the next one goes. */
const RETRY_SECONDS = [5, 15, 60];

let running: Promise<void> | null = null;
let again = false;
let tries = 0;
let retry: ReturnType<typeof setTimeout> | undefined;

/** One POST for each of this person's words; adding one that exists returns it, so a repeat is harmless. */
async function pass(queryClient: QueryClient) {
  let failed = false;
  for (const word of unsentWords()) {
    // Offline, the connection's return sends them. Someone else signed in meanwhile: theirs to wait.
    if (!isOnline() || word.by !== (rememberedUser()?.id ?? "")) return;
    try {
      const { tag } = await api<TagResponse>("/tags", { method: "POST", json: { kind: word.kind, label: word.label } });
      // Into the list before it leaves the kept words, and the list read again: a read asked before the POST
      // would take the words away.
      queryClient.setQueryData<Tag[]>(tagsQuery.queryKey, (tags) => [
        ...(tags ?? []).filter((other) => other.kind !== tag.kind || other.slug !== tag.slug),
        tag,
      ]);
      void queryClient.invalidateQueries({ queryKey: tagsQuery.queryKey });
      dropWords(word);
    } catch (error) {
      if (error instanceof ApiError && error.status === 400) {
        dropWords(word);
        couldnt(error, "Couldn't save that tag", "It's on this attempt, but won't be offered next time.");
      } else failed = true;
    }
  }
  clearTimeout(retry);
  if (!failed) tries = 0;
  else if (isOnline()) {
    const seconds = RETRY_SECONDS[Math.min(tries++, RETRY_SECONDS.length - 1)] ?? 60;
    retry = setTimeout(() => void sendWords(queryClient), seconds * 1000);
  }
}

/** Sends what waits, one pass at a time: words kept during a pass go in one more. */
export function sendWords(queryClient: QueryClient): Promise<void> {
  again = true;
  running ??= (async () => {
    while (again) {
      again = false;
      await pass(queryClient);
    }
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Sends at start, when the connection returns, when the app is looked at again and when the outbox has drained. */
export function followWords(queryClient: QueryClient) {
  const send = () => void sendWords(queryClient);
  const connection = subscribeConnection(() => isOnline() && send());
  const shown = () => document.visibilityState === "visible" && send();
  document.addEventListener("visibilitychange", shown);
  let queued = outbox.getSnapshot().entries.length;
  const drain = outbox.subscribe(() => {
    const before = queued;
    queued = outbox.getSnapshot().entries.length;
    if (before && !queued) send();
  });
  send();
  return () => {
    connection();
    drain();
    document.removeEventListener("visibilitychange", shown);
    clearTimeout(retry);
  };
}
