import { useSyncExternalStore } from "react";

/**
 * Words typed into a box that sends them (a thread's message box, the shopping list's add field), kept on this device
 * so they survive navigation, a reload and a killed page, and shared by every field showing the same box. Another tab
 * changing the box (it put words back after a failed send) changes it here too, so a keystroke here can't write over them.
 */
export function boxes(store: {
  key: (name: string) => string;
  load: (name: string) => string;
  save: (name: string, text: string) => void;
}) {
  const memory = new Map<string, string>();
  /** How many of each box's fields have the focus (one, in practice; a field made anew and the one it replaces may overlap). */
  const focused = new Map<string, number>();
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (event) => {
      let changed = false;
      for (const name of memory.keys()) {
        if (event.key !== null && event.key !== store.key(name)) continue;
        memory.delete(name);
        changed = true;
      }
      if (changed) notify();
    });
  }
  const read = (name: string): string => {
    const known = memory.get(name);
    if (known !== undefined) return known;
    let text = "";
    try {
      text = store.load(name);
    } catch {
      // Storage blocked: the words live as long as the page.
    }
    memory.set(name, text);
    return text;
  };
  /** Sets (or, with an empty text, clears) the box. */
  const set = (name: string, text: string) => {
    memory.set(name, text);
    try {
      store.save(name, text);
    } catch {
      // See above.
    }
    notify();
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };
  /** The box's words and their setter. */
  const use = (name: string): [string, (text: string) => void] => {
    const text = useSyncExternalStore(
      subscribe,
      () => read(name),
      () => "",
    );
    return [text, (next) => set(name, next)];
  };
  /** Its field took or lost the focus. */
  const focus = (name: string, on: boolean) => {
    const count = Math.max(0, (focused.get(name) ?? 0) + (on ? 1 : -1));
    if (count) focused.set(name, count);
    else focused.delete(name);
  };
  /** Empty and nobody typing in it: words can go in without joining any. */
  const free = (name: string) => !focused.has(name) && !read(name).trim();
  return { read, set, use, focus, free };
}

/**
 * Words that couldn't be sent go back into their box ahead of anything typed since, each on its own line, so nothing
 * typed is lost and nothing is joined to other words.
 */
export const withWordsBack = (typed: string, words: string) => (typed ? `${words}\n${typed}` : words);

/**
 * The box without words that turned out to be sent after all (they had gone back into it): only as they went back,
 * alone or ahead of what was typed since, and only once. Words edited since are the person's and stay.
 */
export function withoutWords(typed: string, words: string): string {
  if (typed === words) return "";
  if (typed.startsWith(`${words}\n`)) return typed.slice(words.length + 1);
  return typed;
}
