import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { CheckIcon, type Icon } from "./icons";

/**
 * A picture that is in unless a tap takes it out (prints answered together). In, it carries a mark: a plain check in
 * ink, or what was said of it. Out, or no longer to be picked, it dims and says why. The whole tile is the button.
 */
export function PickPicture({
  picture,
  label,
  caption,
  outWords,
  mark,
  disabled,
  onToggle,
  className,
}: {
  picture: ReactNode;
  /** What it is, for a screen reader: "Attempt 2". */
  label: string;
  /** Under the picture: what tells it from the ones beside it. */
  caption: string;
  /** Set once it is not in: "On its own". */
  outWords?: string;
  /** The mark's colour and icon once something is said of it. */
  mark?: { icon: Icon; className: string };
  /** Nothing left to pick: no mark, ticked or to tick. */
  disabled?: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const Mark = mark?.icon ?? CheckIcon;
  return (
    <button
      type="button"
      aria-pressed={!outWords}
      aria-label={[label, outWords?.toLowerCase(), caption].filter(Boolean).join(", ")}
      disabled={disabled}
      onClick={onToggle}
      className={cn("pressable focus-ring flex min-w-0 flex-col gap-1.5 rounded-lg text-left", className)}
    >
      <span className="bg-tile shadow-soft relative block aspect-4/3 w-full overflow-hidden rounded-lg">
        <span className={cn("block size-full transition-opacity [&>*]:size-full", outWords && "opacity-55")}>
          {picture}
        </span>
        {!disabled && (
          <span
            aria-hidden
            className={cn(
              "absolute top-2 right-2 flex size-6 items-center justify-center rounded-full",
              outWords ? "bg-veil ring-on-veil ring-2 ring-inset" : (mark?.className ?? "bg-select text-on-select"),
            )}
          >
            {!outWords && <Mark size={14} weight="bold" />}
          </span>
        )}
      </span>
      <span className="text-caption text-ink-soft px-0.5 font-medium">{outWords ?? caption}</span>
    </button>
  );
}
