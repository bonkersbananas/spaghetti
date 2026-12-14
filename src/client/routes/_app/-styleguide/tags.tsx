import { type TagFilter, tagUses } from "@shared/idea-tags";
import type { TagSuggestion } from "@shared/tag-suggest";
import { useState } from "react";
import TagNote from "@/components/ideas/TagNote";
import { ToggleChip } from "@/components/ui/Chip";
import { ChipDivider, ChipRow } from "@/components/ui/FilterChips";
import TagField from "@/components/ui/TagField";
import { TagFilterChip } from "@/components/ui/TagFilter";
import { TagOffer } from "@/components/ui/TagOffer";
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

const SUGGESTIONS: TagSuggestion[] = [
  { key: "kitchen", label: "Kitchen", source: "words" },
  { key: "desk", label: "Desk", source: "burst" },
  { key: "40c3", label: "40C3", source: "claude", why: "the 40C3 logo printed on the lanyard" },
];

/** Capture's TagField: twelve tags in use, folded after the five used most lately (decision 0102). */
const MANY = [
  "40C3",
  "Gifts",
  "Desk",
  "Kitchen",
  "Upgrades for the printer corners",
  "Workshop",
  "Bike",
  "Fidget",
  "Garden",
  "Bathroom",
  "Toys",
  "Spares",
].map((label, index) => ({ key: label.toLowerCase(), label, count: 12 - index }));

function CaptureFold() {
  const [own, setOwn] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  return open ? (
    <TagField uses={MANY} own={own} fold={5} onAdd={(tag) => setOwn([...own, tag])} onClose={() => setOpen(false)} />
  ) : (
    <div className="-ml-2.5 flex flex-wrap items-center gap-1.5">
      {own.map((tag) => (
        <TagChip key={tag} onRemove={() => setOwn(own.filter((other) => other !== tag))}>
          {tag}
        </TagChip>
      ))}
      <TagButton onClick={() => setOpen(true)}>Tag</TagButton>
    </div>
  );
}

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
      note="Short words people give an idea, only if they want to (40C3, Gifts, Kitchen), to narrow the inbox by. On an idea the tags are a line of TagChips above the title's chips: facts, soft pills after a faint #, the cross takes one off with no undo. TagButton is the quiet way to add one (no ring: the dashed ring is for offers to take); it opens TagField, a line like the “for” line with the tags in use under it (in capture the five used most lately, without counts, then “N more” that shows the rest in place, alphabetically, when it hides four or more). A TagOffer is a suggested tag (decision 0101): the dashed offer “+ 40C3” before it, one tap takes it, the cross dismisses it for good; Claude's carries its sparkle, and the tooltip says where each came from. On Ideas the TagFilterChips lead the filter row, most used first, with a divider before “Has a model” (decision 0102): a tap shows only its ideas (the ink pill), a second tap shows everything; the FilterNote under the row says what is hidden and offers the other way, “all but”, in words."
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
          <Label>In capture: the five used most lately, the rest (A–Z) in place behind “N more”</Label>
          <CaptureFold />
          <Label>Suggested (words, burst, Claude)</Label>
          <div className="flex flex-wrap items-center gap-1.5">
            {SUGGESTIONS.filter((one) => !own.includes(one.label)).map((suggestion) => (
              <TagOffer
                key={suggestion.key}
                suggestion={suggestion}
                onTake={() => setOwn([...own, suggestion.label])}
                onDismiss={() => setOwn(own)}
              />
            ))}
          </div>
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
            <ChipDivider />
            <ToggleChip count={30}>Has a model</ToggleChip>
            <ToggleChip count={16}>Needs designing</ToggleChip>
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
    </Section>
  );
}
