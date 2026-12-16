import type { TagFilter, TagUse } from "@shared/idea-tags";
import { useState } from "react";
import { collapseChips, MoreChip, ToggleChip } from "@/components/ui/Chip";
import { ChipDivider, ChipRow } from "@/components/ui/FilterChips";
import { TagFilterChip } from "@/components/ui/TagFilter";
import { cn } from "@/lib/cn";
import { scrollBehavior } from "@/lib/motion";

/** How many tags the row shows before "N more": a long list never pushes the inbox down (decision 0100). */
const MOST_TAGS = 5;
const KEY = "spaghetti:ideas-tag-filter";

function storedFilter(): TagFilter | null {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (kept?.mode === "only" || kept?.mode === "hide") return { key: String(kept.key), mode: kept.mode };
  } catch {}
  return null;
}

/**
 * The tag filter on Ideas, remembered on this device across visits (an event lasts days): `filter` is what is kept,
 * `lead` the tag that was on when the page opened, which leads the row so it is never out of sight on a phone.
 */
export function useTagFilter() {
  const [filter, setFilterState] = useState(storedFilter);
  const [lead] = useState(() => filter?.key ?? null);
  const setFilter = (next: TagFilter | null) => {
    setFilterState(next);
    try {
      if (next) localStorage.setItem(KEY, JSON.stringify(next));
      else localStorage.removeItem(KEY);
    } catch {}
  };
  return { filter, setFilter, lead };
}

export type ModelFilter = "model" | "design" | null;

interface IdeaFiltersProps {
  /** Ideas in the whole inbox that have a model: the model chips are offered once there is one. */
  modelCount: number;
  /** What each model chip would leave, with the tag filter on: those with a model, and those that need designing. */
  has: number;
  needs: number;
  model: ModelFilter;
  onModel: (filter: ModelFilter) => void;
  /** The tags the inbox uses, most used first. */
  uses: readonly TagUse[];
  tag: TagFilter | null;
  onTag: (filter: TagFilter | null) => void;
  /** The tag on when the page opened: it leads the tags. */
  lead: string | null;
}

/**
 * Ideas' filter row (decision 0100, amending 0092): the tags the inbox uses, most used first (the one on when the page
 * opened leading), the first five and "N more", then "Has a model" and "Needs designing". A tag's tap shows only its ideas, a second tap shows everything again;
 * "all but" is offered in words by the `TagNote` under the row once a tag is on.
 */
export function IdeaFilters({ modelCount, has, needs, model, onModel, uses, tag, onTag, lead }: IdeaFiltersProps) {
  const [expanded, setExpanded] = useState(false);
  const ordered = lead ? [...uses.filter((use) => use.key === lead), ...uses.filter((use) => use.key !== lead)] : uses;
  const { shown, hidden } = collapseChips(ordered, {
    visible: MOST_TAGS,
    picked: (use) => use.key === tag?.key,
    expanded,
  });
  const chip = (use: TagUse) => (
    <TagFilterChip
      key={use.key}
      count={use.count}
      state={tag?.key === use.key ? tag.mode : null}
      onClick={(event) => {
        const chip = event.currentTarget;
        onTag(tag?.key === use.key ? null : { key: use.key, mode: "only" });
        // On a phone the row scrolls: a picked chip is never left half under its fading end.
        requestAnimationFrame(() =>
          chip.scrollIntoView({ block: "nearest", inline: "nearest", behavior: scrollBehavior() }),
        );
      }}
    >
      {use.label}
    </TagFilterChip>
  );
  return (
    // No padding of its own from md, where the row sits on the heading's baseline as the old group did.
    <ChipRow label="Filter ideas" className="min-w-0 flex-1 md:py-0">
      {/* The tags lead: on a phone the row scrolls, and the model chips are two of a kind people find past them. */}
      {shown.map(chip)}
      {hidden > 0 && <MoreChip hidden={hidden} onClick={() => setExpanded(true)} />}
      {modelCount > 0 && shown.length > 0 && <ChipDivider />}
      {modelCount > 0 && (
        // From md the row wraps with no hairline: the two model chips keep together, so "N more" ends the tags;
        // on a phone they are simply the next chips in the scrolling row. They follow the tags (never pushed to
        // the right edge, where a wrapped row left them alone on a second line).
        <span className={cn("contents", shown.length > 0 && "md:flex md:shrink-0 md:gap-2")}>
          <ToggleChip
            selected={model === "model"}
            count={has}
            onClick={() => onModel(model === "model" ? null : "model")}
          >
            Has a model
          </ToggleChip>
          <ToggleChip
            selected={model === "design"}
            count={needs}
            onClick={() => onModel(model === "design" ? null : "design")}
          >
            Needs designing
          </ToggleChip>
        </span>
      )}
    </ChipRow>
  );
}
