import { type ComponentPropsWithRef, useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { useSpellYou } from "@/lib/spell-you";
import { useWarmSoon } from "@/lib/warm-soon";
import { forNames, loadForNames } from "./for-names-load";
import { PICK_GRACE, useChipPick } from "./offers";

interface ForFieldProps extends Omit<ComponentPropsWithRef<"input">, "type" | "id" | "ref" | "onBlur"> {
  /** The focus left the line and its chips. */
  onBlur?: () => void;
  /** Open although nobody is named yet, because `ForOffer`'s pencil was tapped: the field takes the focus. */
  asking?: boolean;
  /** The field took the focus: the page keeps it open and hides `ForOffer` until `onDone`. */
  onOpen?: () => void;
  /** The field lost the focus while empty: the page can put `ForOffer` back. */
  onDone?: () => void;
  /** How the line reads to this person ("you", "you & Mila"): shown until it is edited, when the names as typed show. */
  shownAs?: string;
  /** Offer the names used before while it is edited (`ForNames`): whose line it is, and what a tap on one writes. */
  names?: { itemId: string; onPick: (forWhom: string) => void };
}

/**
 * "for Mila": who an idea or build is for, quiet under the title. It reads as a line of text, also while edited: like
 * the title, it shows the caret and no focus ring. While it is edited the names used before stand under it.
 * Nobody named, it draws nothing: the page offers `ForOffer` among its chips, so a page without a name has no empty
 * field on it, and its pencil opens this line with the focus in it.
 */
export function ForField({
  className,
  asking = false,
  shownAs,
  names,
  onOpen,
  onDone,
  onFocus,
  onBlur,
  onChange,
  ...props
}: ForFieldProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [editing, setEditing] = useState(false);
  const [typed, setTyped] = useState(false);
  // The line as it was when it took the focus (`ForNames` may load later, after something was typed).
  const opened = useRef("");
  const value = String(props.value ?? props.defaultValue ?? "");
  const latest = useRef(value);
  latest.current = value;
  const { picking, pick, end } = useChipPick(input);
  const field = forNames.use();
  const spellYou = useSpellYou();
  useWarmSoon(loadForNames);
  // The line as it reads to others is drawn over the field, which keeps the names as typed and shows them while edited.
  const shown = !editing && shownAs && shownAs !== value.trim() ? shownAs : undefined;

  useEffect(() => {
    if (asking) input.current?.focus();
  }, [asking]);

  // A press elsewhere takes the focus before its click: folding the chips away at once would move what was pressed out
  // from under the finger, so the line closes after the click.
  const pressing = useRef(false);
  const closing = useRef<(() => void) | undefined>(undefined);
  const close = () => {
    closing.current = undefined;
    setEditing(false);
    // "you" typed on the line: the field takes the name it is stored as. One that was there before isn't the reader's
    // to rename by looking.
    const said = latest.current === opened.current ? latest.current : spellYou(latest.current);
    if (said !== latest.current) {
      latest.current = said;
      names?.onPick(said);
    }
    onBlur?.();
    if (!latest.current.trim()) onDone?.();
  };
  useEffect(() => {
    if (!editing) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const over = () => {
      clearTimeout(timer);
      pressing.current = false;
      // After the click's own handlers have run.
      timer = setTimeout(() => closing.current?.());
    };
    const down = () => {
      clearTimeout(timer);
      pressing.current = true;
    };
    // A press that never becomes a click (a scroll, a drag) is over a moment after it ends.
    const up = () => {
      clearTimeout(timer);
      timer = setTimeout(over, PICK_GRACE);
    };
    const events = [
      ["pointerdown", down],
      ["pointerup", up],
      ["pointercancel", over],
      ["click", over],
    ] as const;
    for (const [type, listener] of events) document.addEventListener(type, listener, true);
    return () => {
      clearTimeout(timer);
      for (const [type, listener] of events) document.removeEventListener(type, listener, true);
    };
  }, [editing]);

  if (!value.trim() && !asking) return null;
  const Names = editing && names && !props.readOnly ? field?.default : undefined;
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: hears its own field and chips.
    <div
      ref={box}
      className={cn("flex flex-col gap-1.5", className)}
      // The line is left when the focus leaves it and its chips (Tab walks from one to the other).
      onBlur={(event) => {
        if (picking.current || event.currentTarget.contains(event.relatedTarget)) return;
        if (pressing.current) closing.current = close;
        else close();
      }}
      onKeyDown={(event) => {
        if (!names || (event.key !== "Escape" && event.key !== "Enter") || event.nativeEvent.isComposing) return;
        // Enter on a chip picks it.
        if (event.key === "Enter" && event.target !== input.current) return;
        event.preventDefault();
        event.stopPropagation();
        (document.activeElement as HTMLElement | null)?.blur();
      }}
    >
      <div className="text-body flex items-baseline gap-1.5">
        <label htmlFor={id} className="text-ink-faint shrink-0">
          for
        </label>
        <span className="relative flex min-w-0 flex-1">
          <input
            ref={input}
            id={id}
            type="text"
            maxLength={80}
            autoComplete="off"
            enterKeyHint="done"
            placeholder="someone"
            className={cn(
              "placeholder:text-ink-faint min-w-0 flex-1 bg-transparent py-1 focus:shadow-none",
              shown ? "text-transparent" : "text-ink",
            )}
            onFocus={(event) => {
              closing.current = undefined;
              if (!editing) {
                setTyped(false);
                opened.current = latest.current;
              }
              // Open from here on, so clearing the last letter to type another name keeps it (and the page hides the offer).
              setEditing(true);
              loadForNames();
              onOpen?.();
              onFocus?.(event);
            }}
            onChange={(event) => {
              setTyped(true);
              onChange?.(event);
            }}
            {...props}
          />
          {shown && (
            <span aria-hidden className="text-ink pointer-events-none absolute inset-0 flex items-center">
              <span className="min-w-0 truncate">
                {shown.split(/\b(you)\b/).map((part, index) =>
                  index % 2 ? (
                    <b key={part} className="font-semibold">
                      {part}
                    </b>
                  ) : (
                    part
                  ),
                )}
              </span>
            </span>
          )}
        </span>
      </div>
      {Names && names && (
        <Names
          line={value}
          opened={opened.current}
          typed={typed}
          itemId={names.itemId}
          chips={{ pick, end }}
          onMore={() => input.current?.focus({ preventScroll: true })}
          onPick={(line, tookOff) => {
            latest.current = line;
            setTyped(false);
            names.onPick(line);
            // A name taken off leaves the line open (another may follow); a name given is done.
            if (tookOff) return input.current?.focus({ preventScroll: true });
            pressing.current = false;
            const active = document.activeElement as HTMLElement | null;
            if (active && box.current?.contains(active)) active.blur();
            else close();
          }}
        />
      )}
    </div>
  );
}
