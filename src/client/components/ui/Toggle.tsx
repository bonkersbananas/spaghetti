import type { ComponentPropsWithRef, ReactNode } from "react";
import { cn } from "@/lib/cn";

export interface ToggleProps extends Omit<ComponentPropsWithRef<"button">, "onChange" | "role" | "children"> {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  /** One quiet line under the label: what it does, or why it can't be turned on. */
  hint?: ReactNode;
  /** One line: the hint is read aloud but not drawn. Only for a hint that repeats what the switch and label already show; a reason the switch can't be turned on must stay drawn. */
  oneLine?: boolean;
  /**
   * A choice that goes with something else on the screen rather than a setting of its own (the answer sheet's "Finish
   * the build too"): a smaller switch, a medium-weight soft label and a calmer on-track, so it never becomes a second
   * focal point beside the thing it belongs to. Still a whole-row, 44 px target.
   */
  quiet?: boolean;
}

/**
 * An on/off setting that takes effect at once (no save button). The whole row is the switch, so it is a
 * big target on a phone; name it by its visible label.
 */
export function Toggle({ checked, onChange, label, hint, oneLine, quiet, disabled, className, ...props }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        "pressable focus-ring group -mx-2 flex min-h-12 w-[calc(100%+1rem)] items-center gap-4 rounded-md px-2 py-2 text-left disabled:cursor-not-allowed",
        className,
      )}
      {...props}
    >
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            "group-disabled:text-ink-faint block",
            quiet ? "text-small text-ink-soft font-medium whitespace-nowrap" : "text-body text-ink font-semibold",
          )}
        >
          {label}
        </span>
        {hint && <span className={oneLine ? "sr-only" : "text-small text-ink-faint mt-0.5 block"}>{hint}</span>}
      </span>
      <span
        aria-hidden
        className={cn(
          "rounded-pill duration-fast relative h-7 w-12 shrink-0 transition-colors group-disabled:opacity-50",
          // The inverse of the page, like a selected chip: tomato stays the one action color. Off keeps a quiet edge
          // (ink at 55 %, as an open tick box) and a knob of switch-off (3:1 on the track), so an off setting never
          // reads as a missing one.
          quiet && "h-6 w-10",
          checked ? (quiet ? "bg-select/70" : "bg-select") : "bg-well ring-ink/55 ring-1 ring-inset",
        )}
      >
        <span
          className={cn(
            "rounded-pill shadow-soft duration-fast absolute top-0.5 left-0.5 transition-transform ease-out",
            quiet ? "size-5" : "size-6",
            // Off, the knob is 20 px (24 scaled to 83 %) with an even 4 px gap all round; on, it grows to 24 px at the end.
            checked ? (quiet ? "bg-on-select translate-x-4" : "bg-on-select translate-x-5") : "bg-switch-off scale-83",
          )}
        />
      </span>
    </button>
  );
}
