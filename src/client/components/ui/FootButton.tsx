import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import { ExpandIcon } from "./icons";

/**
 * The quiet control at the very foot of a list that opens a small side of it in place ("Archived 12" under the inbox):
 * `text-small` `ink-faint` words and the caret that turns when it is open (as Disclosure's), never a button's surface,
 * so it reads as a footnote and the page above stays the point. Pulled left by its own padding so the words line up
 * with the page's edge. It is a disclosure (`aria-expanded`); for a way to another page use a link of the same look
 * (`RecentlyDeletedLink`), which has an icon in front instead and no caret.
 */
export function FootButton({
  open,
  onOpen,
  onPrefetch,
  children,
}: {
  open: boolean;
  onOpen: () => void;
  /** Hover or focus: the moment to start loading what it opens. */
  onPrefetch?: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onOpen}
      onPointerEnter={onPrefetch}
      onFocus={onPrefetch}
      className="text-small text-ink-faint hover:text-ink-soft focus-ring -ml-2 inline-flex items-center gap-1.5 rounded-md px-2 py-3 font-semibold"
    >
      {children}
      <ExpandIcon
        size={14}
        weight="bold"
        className={cn("duration-base transition-transform ease-out", open && "rotate-180")}
        aria-hidden
      />
    </button>
  );
}
