import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/cn";
import { type IconProps, NextIcon } from "./icons";

/**
 * A quiet way in near the top of a page to something that lives at its foot or behind a sheet ("Archived 4" on a
 * phone's Ideas): `text-small` `ink-faint` words with a small icon and the count after a real space in tabular figures, a chevron at the end (it opens something), never a pill or a
 * button's surface, so it reads as a footnote and the page below stays the point. Pulled left by its own padding so the
 * words line up with the page's edge; its tap area is 44 px tall. It opens a sheet (`aria-haspopup="dialog"`); for a
 * disclosure that opens in place use `FootButton`.
 */
export function WayIn({
  icon: Icon,
  count,
  label,
  onOpen,
  onPrefetch,
  className,
  children,
}: {
  icon: ComponentType<IconProps>;
  count?: number;
  /** What a screen reader says (the foot's own button already has the plain "Archived 4"): "Archived ideas, 4". */
  label?: string;
  onOpen: () => void;
  /** Hover, focus or the start of a press: the moment to start loading what it opens. */
  onPrefetch?: () => void;
  className?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={label}
      onClick={onOpen}
      onPointerEnter={onPrefetch}
      onPointerDown={onPrefetch}
      onFocus={onPrefetch}
      className={cn(
        "text-small text-ink-faint hover:text-ink-soft focus-ring touch-target relative -ml-2 inline-flex items-center gap-1.5 rounded-md px-2 py-0 leading-5 font-semibold",
        className,
      )}
    >
      <Icon size={16} aria-hidden />
      <span>
        {children}
        {/* The count as Section's is: a real space, tabular figures. */}
        {count !== undefined && (
          <>
            {" "}
            <span aria-hidden className="tabular">
              {count}
            </span>
          </>
        )}
      </span>
      <NextIcon size={14} weight="bold" className="-ml-0.5 shrink-0" aria-hidden />
    </button>
  );
}
