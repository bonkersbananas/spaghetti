import { type TagFilter, type TagUse, tagKey } from "@shared/idea-tags";
import { useState } from "react";
import { collapseChips, MoreChip, ToggleChip } from "@/components/ui/Chip";
import { ChipDivider, ChipRow } from "@/components/ui/FilterChips";
import { FilterNote, FilterNoteAction, TagFilterChip } from "@/components/ui/Tags";

/** How many tags the row shows before "N more": a long list never pushes the inbox down (decision 0100). */
const MOST_TAGS = 5;
const KEY = "spaghetti:ideas-tag-filter";

function storedFilter(): TagFilter | null {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null");
    if (kept && typeof kept === "object" && "key" in kept && "mode" in kept) {
      const { key, mode } = kept as Record<string, unknown>;
      if (typeof key === "string" && (mode === "only" || mode === "hide")) return { key, mode };
    }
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
  /** Ideas in the inbox with a model; the model chips show only when some have one. */
  modelCount: number;
  total: number;
  model: ModelFilter;
  onModel: (filter: ModelFilter) => void;
  /** The tags the inbox uses, most used first. */
  uses: readonly TagUse[];
  tag: TagFilter | null;
  onTag: (filter: TagFilter | null) => void;
  /** The tag on when the page opened: it leads the row. */
  lead: string | null;
}

/**
 * Ideas' filter row (decision 0100, amending 0092): "Has a model" and "Needs designing", then the tags the inbox uses,
 * most used first, the first five and "N more". A tag's tap shows only its ideas, a second tap shows everything again;
 * "all but" is offered in words by the `TagNote` under the row once a tag is on.
 */
export function IdeaFilters({ modelCount, total, model, onModel, uses, tag, onTag, lead }: IdeaFiltersProps) {
  const [expanded, setExpanded] = useState(false);
  const ordered = lead ? [...uses.filter((use) => use.key === lead), ...uses.filter((use) => use.key !== lead)] : uses;
  const { shown, hidden } = collapseChips(ordered, {
    visible: MOST_TAGS,
    picked: (use) => use.key === tag?.key,
    expanded,
  });
  const leading = lead ? shown.filter((use) => use.key === lead) : [];
  const rest = shown.filter((use) => use.key !== lead || !leading.length);
  const chip = (use: TagUse) => (
    <TagFilterChip
      key={use.key}
      count={use.count}
      state={tag?.key === use.key ? tag.mode : null}
      onClick={() => onTag(tag?.key === use.key ? null : { key: use.key, mode: "only" })}
    >
      {use.label}
    </TagFilterChip>
  );
  return (
    // No padding of its own from md, where the row sits on the heading's baseline as the old group did.
    <ChipRow label="Filter ideas" className="min-w-0 flex-1 md:py-0">
      {leading.map(chip)}
      {leading.length > 0 && <ChipDivider />}
      {modelCount > 0 && (
        <>
          <ToggleChip
            selected={model === "model"}
            count={modelCount}
            onClick={() => onModel(model === "model" ? null : "model")}
          >
            Has a model
          </ToggleChip>
          <ToggleChip
            selected={model === "design"}
            count={total - modelCount}
            onClick={() => onModel(model === "design" ? null : "design")}
          >
            Needs designing
          </ToggleChip>
        </>
      )}
      {modelCount > 0 && rest.length > 0 && <ChipDivider />}
      {rest.map(chip)}
      {hidden > 0 && <MoreChip hidden={hidden} onClick={() => setExpanded(true)} />}
    </ChipRow>
  );
}

/**
 * While a tag filter hides ideas, the page says so quietly under the row, so nothing seems lost: "Hiding 23 from 40C3"
 * or "Only 40C3, 31 others hidden", then the other way ("Only 40C3 instead", "Hide 40C3 instead") and "Show all".
 */
export function TagNote({
  use,
  filter,
  hidden,
  onTag,
}: {
  use: TagUse;
  filter: TagFilter;
  hidden: number;
  onTag: (filter: TagFilter | null) => void;
}) {
  const only = filter.mode === "only";
  const flip = { key: tagKey(use.label), mode: only ? "hide" : "only" } as const;
  return (
    <FilterNote
      actions={
        <>
          <FilterNoteAction onClick={() => onTag(flip)}>
            {only ? `Hide ${use.label} instead` : `Only ${use.label} instead`}
          </FilterNoteAction>
          <FilterNoteAction onClick={() => onTag(null)}>Show all</FilterNoteAction>
        </>
      }
    >
      {only
        ? `Only ${use.label}${hidden ? `, ${hidden} other${hidden === 1 ? "" : "s"} hidden` : ""}.`
        : `Hiding ${hidden} from ${use.label}.`}
    </FilterNote>
  );
}
