import { type TagFilter, type TagUse, tagKey } from "@shared/idea-tags";
import { FilterNote, FilterNoteAction } from "@/components/ui/FilterNote";

/**
 * Loaded once a tag filter is on (or the page is idle with tags to filter by), out of the first load.
 *
 * While a tag filter hides ideas, the page says so quietly under the row, so nothing seems lost: "Hiding 23 from
 * 40C3" or "Only 40C3 · 31 hidden", then the other way as a verb ("Hide 40C3", "Show only 40C3") and "Show all".
 */
export default function TagNote({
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
            {only ? `Hide ${use.label}` : `Show only ${use.label}`}
          </FilterNoteAction>
          <FilterNoteAction onClick={() => onTag(null)}>Show all</FilterNoteAction>
        </>
      }
    >
      {only ? `Only ${use.label}${hidden ? ` · ${hidden} hidden` : ""}` : `Hiding ${hidden} from ${use.label}`}
    </FilterNote>
  );
}
