import { type TagFilter, tagUses } from "@shared/idea-tags";
import { useRef, useState } from "react";
import TagNote from "@/components/ideas/TagNote";
import { ActionMenu, ActionMenuItem } from "@/components/ui/ActionMenu";
import { ToggleChip } from "@/components/ui/Chip";
import { ChipDivider, ChipRow } from "@/components/ui/FilterChips";
import { FilterNote } from "@/components/ui/FilterNote";
import TagField from "@/components/ui/TagField";
import { TagFilterChip, type TagFilterState } from "@/components/ui/TagFilter";
import { TagButton, TagChip } from "@/components/ui/Tags";
import { Label, Panel, Section } from "./shared";

/** Ideas as the inbox might hold them during an event: a burst of 40C3, a few gifts, the kitchen. */
const SAMPLE = [
  ...Array.from({ length: 23 }, () => ({ tags: ["40C3"] })),
  ...Array.from({ length: 4 }, () => ({ tags: ["Gifts"] })),
  ...Array.from({ length: 3 }, () => ({ tags: ["Kitchen"] })),
  ...Array.from({ length: 2 }, () => ({ tags: ["Desk", "Gifts"] })),
  ...Array.from({ length: 14 }, () => ({ tags: [] })),
];
const USES = tagUses(SAMPLE);
const TOTAL = SAMPLE.length;
const FORTY = USES[0] ?? { key: "40c3", label: "40C3", count: 23 };

/** Tags on ideas (decision 0100): on an idea, adding one, and as Ideas' filters. */
export function TagsSection() {
  const [own, setOwn] = useState(["Gifts"]);
  const [adding, setAdding] = useState(false);
  const [filter, setFilter] = useState<TagFilter | null>({ key: "40c3", mode: "hide" });
  const hiddenBy = (next: TagFilter) =>
    SAMPLE.filter((item) => item.tags.some((tag) => tag.toLowerCase() === next.key) === (next.mode === "hide")).length;
  return (
    <Section
      id="tags"
      title="Tags"
      note="Short words people give an idea, only if they want to (40C3, Gifts, Kitchen), to narrow the inbox by. On an idea the tags are a line of TagChips above the title's chips: facts, soft pills after a faint #, the cross takes one off with no undo. TagButton is the quiet way to add one (no ring: the dashed ring is for offers to take); it opens TagField, a line like the “for” line with the tags in use under it. On Ideas a TagFilterChip joins the filters after a divider, most used first: a tap shows only its ideas (the ink pill), a second tap shows everything; the FilterNote under the row says what is hidden and offers the other way, “all but”, in words."
    >
      <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
        <Panel className="flex flex-col gap-3">
          <Label>On an idea</Label>
          {own.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {own.map((tag) => (
                <TagChip key={tag} onRemove={() => setOwn(own.filter((other) => other !== tag))}>
                  {tag}
                </TagChip>
              ))}
            </div>
          )}
          <div className="-ml-2.5 flex flex-wrap items-center gap-1">
            <ToggleChip appearance="quiet" tone="semolina">
              Up next
            </ToggleChip>
            {!adding && (
              <TagButton aria-label={own.length ? "Add a tag" : "Tag"} onClick={() => setAdding(true)}>
                Tag
              </TagButton>
            )}
          </div>
          {adding && (
            <TagField
              uses={USES}
              own={own}
              onAdd={(tag) => setOwn(own.includes(tag) ? own : [...own, tag])}
              onClose={() => setAdding(false)}
            />
          )}
          <Label>Without a remove (read-only, offline)</Label>
          <div className="flex gap-2">
            <TagChip>40C3</TagChip>
            <TagChip>Kitchen</TagChip>
          </div>
        </Panel>
        <Panel className="flex flex-col gap-3">
          <Label>Filter chips: off, only, all but</Label>
          <div className="flex flex-wrap gap-2">
            <TagFilterChip count={23} state={null}>
              40C3
            </TagFilterChip>
            <TagFilterChip count={23} state="only">
              40C3
            </TagFilterChip>
            <TagFilterChip count={23} state="hide">
              40C3
            </TagFilterChip>
          </div>
          <Label>The row, live</Label>
          <ChipRow label="Filter ideas (sample)">
            <ToggleChip count={30}>Has a model</ToggleChip>
            <ToggleChip count={16}>Needs designing</ToggleChip>
            <ChipDivider />
            {USES.map((use) => (
              <TagFilterChip
                key={use.key}
                count={use.count}
                state={filter?.key === use.key ? filter.mode : null}
                onClick={() => setFilter(filter?.key === use.key ? null : { key: use.key, mode: "only" })}
              >
                {use.label}
              </TagFilterChip>
            ))}
          </ChipRow>
          {filter ? (
            <TagNote
              use={USES.find((use) => use.key === filter.key) ?? FORTY}
              filter={filter}
              hidden={hiddenBy(filter)}
              onTag={setFilter}
            />
          ) : (
            <p className="text-small text-ink-faint">All {TOTAL} ideas show.</p>
          )}
        </Panel>
      </div>
      <TriedForOnlyAndAllBut />
    </Section>
  );
}

/**
 * The three ways tried for "only this" and "all but this" (decision 0100). Kept while the pull request is reviewed.
 */
function TriedForOnlyAndAllBut() {
  return (
    <div className="mt-8 grid grid-cols-1 gap-8 md:grid-cols-3">
      <Panel className="flex flex-col gap-3">
        <Label>A · One chip, three taps</Label>
        <Cycle />
      </Panel>
      <Panel className="flex flex-col gap-3">
        <Label>B · A menu on the chip</Label>
        <MenuTry />
      </Panel>
      <Panel className="flex flex-col gap-3">
        <Label>C · Tap for only, the note offers all but (chosen)</Label>
        <Chosen />
      </Panel>
    </div>
  );
}

function Cycle() {
  const [state, setState] = useState<TagFilterState>(null);
  const next: Record<string, TagFilterState> = { null: "only", only: "hide", hide: null };
  return (
    <>
      <div className="flex gap-2">
        <TagFilterChip count={23} state={state} onClick={() => setState(next[String(state)] ?? null)}>
          40C3
        </TagFilterChip>
        <TagFilterChip count={4} state={null}>
          Gifts
        </TagFilterChip>
      </div>
      <FilterNote>
        {state === "only"
          ? "Only 40C3. Tap it again to hide them instead."
          : state === "hide"
            ? "Hiding 23 from 40C3. Tap it again to show all."
            : "Tap a tag for only its ideas, again to hide them."}
      </FilterNote>
    </>
  );
}

function MenuTry() {
  const [state, setState] = useState<TagFilterState>(null);
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <div className="flex gap-2">
        <TagFilterChip ref={anchor} count={23} state={state} onClick={() => setOpen(true)} aria-haspopup="menu">
          40C3
        </TagFilterChip>
        <TagFilterChip count={4} state={null}>
          Gifts
        </TagFilterChip>
      </div>
      <ActionMenu open={open} onOpenChange={setOpen} title="40C3" anchor={anchor} titled>
        <ActionMenuItem current={state === "only"} onSelect={() => setState("only")}>
          Only 40C3 · 23
        </ActionMenuItem>
        <ActionMenuItem current={state === "hide"} onSelect={() => setState("hide")}>
          All but 40C3 · 23 ideas
        </ActionMenuItem>
        <ActionMenuItem disabled={!state} onSelect={() => setState(null)}>
          Show all
        </ActionMenuItem>
      </ActionMenu>
      <FilterNote>
        {state === "only" ? "Only 40C3." : state === "hide" ? "Hiding 23 from 40C3." : "Tap a tag to choose."}
      </FilterNote>
    </>
  );
}

function Chosen() {
  const [filter, setFilter] = useState<TagFilter | null>(null);
  return (
    <>
      <div className="flex gap-2">
        <TagFilterChip
          count={23}
          state={filter?.mode ?? null}
          onClick={() => setFilter(filter ? null : { key: "40c3", mode: "only" })}
        >
          40C3
        </TagFilterChip>
        <TagFilterChip count={4} state={null}>
          Gifts
        </TagFilterChip>
      </div>
      {filter ? (
        <TagNote use={FORTY} filter={filter} hidden={23} onTag={setFilter} />
      ) : (
        <FilterNote>All ideas show.</FilterNote>
      )}
    </>
  );
}
