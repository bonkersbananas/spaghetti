import { type ComponentPropsWithRef, type ReactNode, useEffect, useId, useLayoutEffect, useRef } from "react";

/** Characters left at which the field starts counting down. */
const NEAR = 20;

/** Safari has no `field-sizing` yet: there the box is measured. */
const nativeSizing = typeof CSS !== "undefined" && CSS.supports("field-sizing", "content");

interface OwnWordsProps extends Omit<ComponentPropsWithRef<"textarea">, "value" | "maxLength" | "rows"> {
  value: string;
  /** The most it holds. It says so as that comes near: it never just stops taking letters. */
  max: number;
  /** Says what follows the field (the reasons offered), on the line under it: the count sits at that line's end. */
  lead?: ReactNode;
}

/**
 * A sentence of one's own among chips (a reason a print went wrong): the row's whole width, growing to more lines as
 * it is typed, never scrolling sideways or inside. 16 px on phones: iOS Safari zooms into any field set smaller.
 */
export function OwnWords({ value, max, lead, className, ...props }: OwnWordsProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const noteId = useId();
  const left = max - value.length;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the value is the trigger.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || nativeSizing) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);
  // It opened under someone's thumb: bring it up above the keyboard and a sheet's foot.
  // (Braces: newer Chromium answers a promise, which React would take for the effect's cleanup.)
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div className="mt-1.5 flex basis-full flex-col gap-2">
      <textarea
        ref={ref}
        rows={1}
        value={value}
        maxLength={max}
        enterKeyHint="done"
        aria-describedby={left <= NEAR ? noteId : undefined}
        className="rounded-chip bg-ink/4 shadow-well text-body md:text-small text-ink placeholder:text-ink-faint focus:shadow-ring field-sizing-content min-h-9 w-full resize-none overflow-hidden px-3.5 py-1.5 font-semibold focus:outline-none md:min-h-8"
        {...props}
      />
      {(lead || left <= NEAR) && (
        <div className="text-small text-ink-faint flex items-baseline justify-between gap-3 px-0.5">
          <span>{lead}</span>
          {left <= NEAR && (
            <p id={noteId} aria-live="polite" className="text-right">
              {left > 0 ? `${left} characters left` : `That's all one reason holds (${max} characters).`}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
