import { useEffect, useRef } from "react";
import { keepUnsent, unsent } from "./unsent";

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Keeps what is filled into a form that has no autosave of its own (a sheet that adds something when it is submitted,
 * the shopping list's add field) on this device while it is open and not blank, and puts it back the next time the form
 * opens: closing it by accident (Escape, a swipe down, a tap on the backdrop or the tab bar) or a page that is killed in
 * the background loses nothing. Submitting is what ends a draft: call the returned `clear` then.
 *
 * `restore` gets what was kept, once per opening. The form's own reset on opening (to blank or to `initial` values)
 * must run before this hook's effects: declare the hook after it. A form that starts from values it was given (a
 * spool added from a shopping line) passes `name: null`: that draft is not the person's own.
 */
export function useKeptDraft<T>(
  name: string | null,
  { open = true, value, blank, restore }: { open?: boolean; value: T; blank: T; restore: (kept: T) => void },
): { clear: () => void } {
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  // Writing waits until the form has something in it, so the blank form of an opening can't wipe what is waiting.
  const armed = useRef(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: only when it opens; the rest lives in refs.
  useEffect(() => {
    armed.current = false;
    if (!open || !name) return;
    const kept = unsent<T>(name);
    if (kept !== undefined && !same(kept, blank)) restoreRef.current(kept);
  }, [open, name]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: value is the trigger; blank is a constant of the form.
  useEffect(() => {
    if (!open || !name) return;
    const empty = same(value, blank);
    if (!armed.current) {
      if (empty) return;
      armed.current = true;
    }
    keepUnsent(name, empty ? undefined : value);
  }, [value, open, name]);

  return {
    clear: () => {
      armed.current = false;
      if (name) keepUnsent(name, undefined);
    },
  };
}

/**
 * Runs `save` when the screen with a field being edited goes (a route change, a sheet closing) or the page hides, for
 * fields that save when left (`onBlur`): the browser fires no blur for a field that is removed or for a page that is
 * killed, and what was typed would never be sent. `save` must do nothing when there is nothing to send; `active` says
 * whether a field is being edited at all (a bubble that is not editing has nothing to save).
 */
export function useSaveOnLeave(save: () => void, active = true) {
  const latest = useRef({ save, active });
  latest.current = { save, active };
  useEffect(() => {
    const leave = () => {
      if (latest.current.active) latest.current.save();
    };
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      leave();
    };
  }, []);
}
