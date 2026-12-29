import type { Tag } from "@shared/api";
import type { TagKind } from "@shared/attempts";
import { useMemo, useSyncExternalStore } from "react";
import { rememberedUser } from "./queries";

/**
 * Own reasons and success notes whose words the server hasn't confirmed. A print holds only the slug,
 * so until then these are the only copy of "Föremålet lossnade från plattan": kept on this device from before the send,
 * shown with the list of tags, and sent by lib/unsent-words-send.ts. Each is its writer's: it stays through a sign-out,
 * like the outbox, but is never shown or sent for someone else.
 */
export interface UnsentWord extends Tag {
  by: string;
}

const STORE = "spaghetti:unsent-words";
/** Where localStorage is blocked or full, the words live as long as the page. */
let memory = "[]";
let stored = true;
const listeners = new Set<() => void>();

const me = () => rememberedUser()?.id ?? "";

function raw(): string {
  if (!stored) return memory;
  try {
    return localStorage.getItem(STORE) ?? "[]";
  } catch {
    return memory;
  }
}

function parse(text: string): UnsentWord[] {
  try {
    const words = JSON.parse(text);
    return Array.isArray(words) ? words : [];
  } catch {
    return [];
  }
}

function write(words: UnsentWord[]) {
  memory = JSON.stringify(words);
  if (stored) {
    try {
      if (words.length) localStorage.setItem(STORE, memory);
      else localStorage.removeItem(STORE);
    } catch {
      stored = false;
    }
  }
  for (const listener of listeners) listener();
}

const same = (a: UnsentWord, b: UnsentWord) => a.kind === b.kind && a.slug === b.slug && a.by === b.by;

/** The signed-in person's words still to be sent. */
export const unsentWords = () => parse(raw()).filter((word) => word.by === me());

/** Keeps words until the server has them. The first wording of a slug stands, as it does on the server. */
export function keepWords(kind: TagKind, slug: string, label: string) {
  const word = { kind, slug, label, by: me() };
  const words = parse(raw());
  if (!words.some((other) => same(other, word))) write([...words, word]);
}

/** The server answered for these words: saved, or refused. */
export const dropWords = (word: UnsentWord) => write(parse(raw()).filter((other) => !same(other, word)));

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab's words, or its send.
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

export function useUnsentWords(): UnsentWord[] {
  const text = useSyncExternalStore(subscribe, raw, () => "[]");
  const user = me();
  return useMemo(() => parse(text).filter((word) => word.by === user), [text, user]);
}
