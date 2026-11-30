import { keycaps, SHORTCUT_ENTRIES, type ShortcutId, shortcutKeys } from "@shared/shortcuts";
import { useEffect, useRef } from "react";

/** What to do for each shortcut a screen handles. Leave a key out (or undefined) when it would do nothing. */
export type HotkeyHandlers = Partial<Record<ShortcutId, (() => void) | undefined>>;

export function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
}

/** A control Enter presses: a shortcut on Enter (open the picked card) must leave it its own press. */
const ACTIVATES =
  "a[href], button, summary, [role=button], [role=link], [role=menuitem], [role=checkbox], [role=radio], [role=tab], [role=switch], [role=option]";
/**
 * Whether the person moved the highlight (J/K, the arrows) since focus last landed somewhere: then Enter is for the
 * highlight, not for the control that still holds a focus nobody sees.
 */
let movedSinceFocus = false;
/** Whether the focus the page holds came from a click or touch: it shows no ring, so nobody sees it. */
let focusedByPointer = false;
let pointerAt = -Infinity;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", () => (pointerAt = performance.now()), true);
  window.addEventListener("focusin", () => {
    movedSinceFocus = false;
    focusedByPointer = performance.now() - pointerAt < 400;
  });
}
/**
 * Enter presses a control that has the focus the person can see (Tab put it there). A button a click focused shows
 * no ring, and one the highlight moved on from isn't what they mean.
 */
const pressesControl = (target: EventTarget | null) =>
  !movedSinceFocus && !focusedByPointer && target instanceof HTMLElement && target.matches(ACTIVATES);

/**
 * When a text field last lost the focus to nothing (it was removed, or switched to read-only): the letters still
 * arriving a moment later were typed into it, and are not shortcuts.
 */
let lostTypingAt = -Infinity;
/** The last printable key pressed inside a text field: a field that vanishes while someone is typing in it. */
let typedAt = -Infinity;
/** When Escape was last pressed: a sheet it closes takes its note with it, on purpose. */
let escapedAt = -Infinity;
const JUST_LOST_MS = 1000;
if (typeof window !== "undefined") {
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key === "Escape") escapedAt = performance.now();
      if (isTyping(event.target) && event.key.length === 1 && !event.metaKey && !event.ctrlKey)
        typedAt = performance.now();
    },
    true,
  );
  window.addEventListener("focusout", (event) => {
    const field = event.target;
    if (!isTyping(field) || (event as FocusEvent).relatedTarget) return;
    // Only a field that was taken away (removed, or made read-only) counts: leaving one on purpose (Enter, Escape,
    // a click on empty space) must not swallow the shortcut pressed next. Escape that closes a sheet removes the field
    // with it, so a press of Escape just before is the person leaving, not the field vanishing.
    setTimeout(() => {
      if (performance.now() - escapedAt < 1000) return;
      const el = field as HTMLInputElement;
      // Only while words were arriving: a sheet closed with its field focused, long after the last key, is not it.
      const typing = performance.now() - typedAt < 1500;
      if (typing && (!el.isConnected || el.readOnly || el.disabled)) lostTypingAt = performance.now();
    }, 0);
  });
}
/** A key that arrives just after the field being typed in vanished, with nowhere to go. */
const justLostTyping = (target: EventTarget | null) =>
  (target === document.body || target === null) && performance.now() - lostTypingAt < JUST_LOST_MS;

/** Whether the person is on a Mac, for ⌘ against Ctrl. */
export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** The keycaps for a shortcut's first key, for hints beside buttons: ["G", "I"], ["⌘", "K"]. */
export function shortcutCaps(id: ShortcutId): string[] {
  const first = shortcutKeys(id)[0];
  return first ? keycaps(first, isMac) : [];
}

/** A shortcut's keys for aria-keyshortcuts: "mod+backspace" → "Meta+Backspace" on a Mac, "Control+Backspace" elsewhere. */
export function ariaShortcuts(id: ShortcutId): string {
  return shortcutKeys(id)
    .map((combo) =>
      combo
        .split("+")
        .map((part) => (part === "mod" ? (isMac ? "Meta" : "Control") : part[0]?.toUpperCase() + part.slice(1)))
        .join("+"),
    )
    .join(" ");
}

/**
 * A key press as the registry writes it: "c", "?", "arrowdown", "mod+k".
 * Null when Alt is held (those belong to the browser and the system).
 */
export function comboOf(event: KeyboardEvent): string | null {
  if (event.altKey) return null;
  const key = event.key.toLowerCase();
  return event.metaKey || event.ctrlKey ? `mod+${key}` : key;
}

/**
 * Binds handlers to the shortcuts in `shared/shortcuts.ts`: single keys
 * ("c", "/"), two keys in a row ("g i") and ⌘/Ctrl combos. Ignored while
 * typing in a field or while a dialog is open; ⌘/Ctrl combos work inside
 * fields too (⌘K from the note you are writing), but not over a dialog.
 */
// The first key of a two-key shortcut ("g" of "g i"), shared by every useHotkeys on the page: a screen's own handler
// for "j" must not swallow the "j" of "g j" that the shell is waiting for. It lapses by itself.
let pending: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

export function useHotkeys(handlers: HotkeyHandlers) {
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;

  useEffect(() => {
    /** Combo → handler, for the shortcuts this screen handles right now. */
    function bound(): Map<string, () => void> {
      const map = new Map<string, () => void>();
      for (const [id, keys] of SHORTCUT_ENTRIES) {
        const handler = handlersRef.current[id];
        if (handler) for (const key of keys) map.set(key, handler);
      }
      return map;
    }

    function onKeyDown(event: KeyboardEvent) {
      const key = comboOf(event);
      if (event.defaultPrevented || key === null || document.querySelector("[role=dialog]")) return;
      const modified = key.startsWith("mod+");
      if (key === "enter" && pressesControl(event.target)) {
        // Enter ends a two-key sequence too: "g", Enter on a link, "i" is not Go to Ideas.
        clearTimeout(timer);
        pending = null;
        return;
      }
      if (!modified && (isTyping(event.target) || justLostTyping(event.target))) return;
      // ⌘/Ctrl+Backspace in a field deletes a word, and must not delete an idea.
      if (modified && isTyping(event.target) && (key === "mod+backspace" || key === "mod+delete")) return;
      const map = bound();
      const handler = map.get(pending && !modified ? `${pending} ${key}` : key);
      if (handler) {
        event.preventDefault();
        clearTimeout(timer);
        pending = null;
        if (key !== "enter") movedSinceFocus = true;
        handler();
        return;
      }
      // Only the screen that owns two-key shortcuts (the shell) starts or ends a sequence, so another screen's own
      // handler for "j" can't swallow the "j" of "g j", and a wrong second key ends it.
      const keys = [...map.keys()];
      if (modified || !keys.some((k) => k.includes(" "))) return;
      clearTimeout(timer);
      if (pending) pending = null;
      else if (keys.some((k) => k.startsWith(`${key} `))) {
        pending = key;
        timer = setTimeout(() => (pending = null), 1200);
      }
    }

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
