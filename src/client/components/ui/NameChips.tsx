import { type ReactNode, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { FoldButton } from "./FoldButton";

export interface NameChip {
  id: string;
  /** What the chip says: the name of a build, an idea, a spool. */
  label: string;
  /** Draws the router link around `children` with `className`: each chip knows where it goes. */
  link: (props: { className: string; children: ReactNode }) => ReactNode;
}

/** The one look of a name that is a link on a week's page: a quiet pill, no underline. */
const chip =
  "bg-ink/6 text-ink-soft hover:text-ink hover:bg-ink/10 pressable focus-ring touch-target duration-fast text-small relative inline-flex h-7 max-w-full min-w-0 items-center rounded-pill px-3 font-semibold transition-colors md:h-6";

/**
 * A few things by name, as calm pills under the sentence that counts them (not underlined names inside it): the first
 * `visible` and a quiet "N more" that opens the rest in place, moving the focus to the first one it added. The page's
 * one style for names that are links.
 */
export function NameChips({ items, visible = 4, label }: { items: NameChip[]; visible?: number; label: string }) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  // A fold for one thing costs as much as the thing.
  const shown = open || items.length <= visible + 1 ? items : items.slice(0, visible);
  const hidden = items.length - shown.length;
  return (
    <div className="flex flex-col gap-1">
      <ul ref={list} aria-label={label} className="m-0 flex list-none flex-wrap gap-x-2 gap-y-2 p-0">
        {shown.map((item) => (
          <li key={item.id} className="flex max-w-full min-w-0">
            {item.link({ className: cn(chip), children: <span className="truncate">{item.label}</span> })}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <FoldButton
          count={hidden}
          onOpen={() => {
            setOpen(true);
            // The button leaves with the fold: the first new chip takes the focus.
            requestAnimationFrame(() => list.current?.querySelectorAll("a")[visible]?.focus());
          }}
        />
      )}
    </div>
  );
}
