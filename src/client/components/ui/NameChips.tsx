import { type ReactNode, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { collapseChips, MoreChip } from "./Chip";
import { CutName } from "./CutName";

export interface NameChip {
  id: string;
  /** What the chip says: the name of a build, an idea, a spool. */
  label: string;
  /** Draws the router link around `children` with `className`: each chip knows where it goes. */
  link: (props: { className: string; children: ReactNode }) => ReactNode;
  /** The small round picture or colour dot the name starts with. */
  lead?: ReactNode;
}

/** The one look of a name that is a link inside a sentence: calm, ink, underlined quietly. */
export const nameLink = "text-ink decoration-ink/30 hover:decoration-ink underline underline-offset-4";

const chip =
  "bg-ink/6 text-ink hover:bg-ink/10 pressable focus-ring touch-target duration-fast text-small relative inline-flex h-7 max-w-full min-w-0 items-center gap-2 rounded-pill px-3 font-semibold transition-colors md:h-6";

/** A build's or idea's cover, small and round, loaded when it nears the screen: the chip is a place, not a tag. */
export function ChipThumb({ src, color }: { src: string; color: string }) {
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      style={{ backgroundColor: color }}
      className="ring-ink/10 -ml-2 size-5 shrink-0 rounded-full object-cover ring-1 ring-inset"
    />
  );
}

/**
 * Several things by name, as pills under the sentence that counts them: the first `visible`, then "N more" as the
 * row's last chip, which opens the rest in place and moves the focus to the first one it added. It never hides two
 * or fewer. A name that is alone belongs in its sentence as a `nameLink`, not here. Where a build or idea has a
 * picture the pill starts with it, a spool with its colour dot, so a pill reads as a place you can go and not a tag.
 */
export function NameChips({ items, visible = 4, label }: { items: NameChip[]; visible?: number; label: string }) {
  const [expanded, setExpanded] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const { shown, hidden } = collapseChips(items, { visible, picked: () => false, expanded });
  const fold = hidden > 2;
  const row = fold ? shown : items;
  return (
    <ul ref={list} aria-label={label} className="m-0 flex list-none flex-wrap items-center gap-x-2 gap-y-2 p-0">
      {row.map((item) => (
        <li key={item.id} className="flex max-w-full min-w-0">
          {item.link({
            className: cn(chip, item.lead ? "pl-2" : undefined),
            children: (
              <>
                {item.lead}
                <CutName>{item.label}</CutName>
              </>
            ),
          })}
        </li>
      ))}
      {fold && (
        <li className="flex">
          <MoreChip
            small
            hidden={hidden}
            onClick={() => {
              setExpanded(true);
              // The chip leaves with the fold: the first new one takes the focus.
              requestAnimationFrame(() => list.current?.querySelectorAll("a")[visible]?.focus());
            }}
          />
        </li>
      )}
    </ul>
  );
}
