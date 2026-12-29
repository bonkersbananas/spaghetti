import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { CheckIcon } from "./icons";

/**
 * A picture that is in unless a tap takes it out (the prints answered together): in, it carries a check; out, it dims
 * and says what happens to it instead. The whole tile is the button.
 */
export function PickPicture({
  picture,
  label,
  caption,
  outWords,
  out,
  onToggle,
}: {
  picture: ReactNode;
  /** What it is, for a screen reader: "Attempt 2". */
  label: string;
  /** Under the picture while it is in. */
  caption: string;
  /** Under it, and on it, once taken out: "On its own". */
  outWords: string;
  out: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={!out}
      aria-label={out ? `${label}, ${outWords.toLowerCase()}` : label}
      onClick={onToggle}
      className="pressable focus-ring group flex min-w-0 flex-col gap-1.5 rounded-lg text-left"
    >
      <span className="bg-tile shadow-soft relative block aspect-4/3 w-full overflow-hidden rounded-lg">
        <span className={cn("block size-full transition-opacity [&>*]:size-full", out && "opacity-55")}>{picture}</span>
        <span
          aria-hidden
          className={cn(
            "absolute top-2 right-2 flex size-6 items-center justify-center rounded-full transition-transform",
            out ? "bg-veil ring-on-veil ring-2 ring-inset" : "bg-basil text-on-accent shadow-soft",
          )}
        >
          {!out && <CheckIcon size={14} weight="bold" />}
        </span>
      </span>
      <span className="text-caption text-ink-soft px-0.5 font-medium" aria-hidden>
        {out ? outWords : caption}
      </span>
    </button>
  );
}
