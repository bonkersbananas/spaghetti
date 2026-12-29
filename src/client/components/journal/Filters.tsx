import type { Person } from "@shared/api";
import { tagLabel } from "@shared/attempts";
import { OUTCOME_FILTER_LABELS, OUTCOME_FILTERS, type OutcomeFilter } from "@shared/journal";
import { displayName } from "@shared/people";
import { useQuery } from "@tanstack/react-query";
import { isValidElement, type ReactNode, useState } from "react";
import { outcomeIcons } from "@/components/builds/Outcome";
import { Avatar } from "@/components/ui/Avatar";
import { Button } from "@/components/ui/Button";
import { type ChipTone, ToggleChip } from "@/components/ui/Chip";
import { ChipDivider, ChipRow, FilterGroup } from "@/components/ui/FilterChips";
import { CloseIcon, type Icon, LessonsIcon } from "@/components/ui/icons";
import { type Filters as FilterValues, facetsQuery, hasFilters } from "@/lib/journal";
import { peopleQuery } from "@/lib/queries";
import { useTagOptions } from "@/lib/tag-options";

const outcomeLook: Record<OutcomeFilter, { icon: Icon; tone: ChipTone }> = {
  failures: { icon: LessonsIcon, tone: "tomato" },
  success: { icon: outcomeIcons.success, tone: "basil" },
  partial: { icon: outcomeIcons.partial, tone: "semolina" },
  failed: { icon: outcomeIcons.failed, tone: "tomato" },
};

/** "Only failures" first: the wall of lessons. */
const outcomeOrder: OutcomeFilter[] = ["failures", ...OUTCOME_FILTERS.filter((value) => value !== "failures")];

interface FiltersProps {
  value: FilterValues;
  onChange: (next: FilterValues) => void;
  /** "row" scrolls sideways (phones, narrow desktops); "column" stacks groups (the desktop filter column). */
  layout: "row" | "column";
  /** Offer failure tags and success notes too (search). */
  tags?: boolean;
}

/**
 * Filter chips for the journal and search: outcome, material, person (and
 * tags in search). Tapping a picked chip again clears it.
 */
export function Filters({ value, onChange, layout, tags = false }: FiltersProps) {
  const { data: facets } = useQuery(facetsQuery);
  const { data: people } = useQuery(peopleQuery);
  const failureOptions = useTagOptions("failure");
  const successOptions = useTagOptions("success");

  const toggle = <K extends keyof FilterValues>(key: K, next: FilterValues[K]) =>
    onChange({ ...value, [key]: value[key] === next ? undefined : next });

  const materials = [...(facets?.materials.map((m) => m.value) ?? [])].slice(0, 6);
  if (value.material && !materials.includes(value.material)) materials.unshift(value.material);
  // Nobody filters by a sentence, and it would make the row two lines tall: search finds it by any of its words.
  const tagList = (facets?.tags ?? [])
    .filter(
      (tag) =>
        tag.slug === value.tag ||
        tagLabel(tag.kind, tag.slug, tag.kind === "failure" ? failureOptions : successOptions).length <= 30,
    )
    .slice(0, 8);
  if (value.tag && !tagList.some((tag) => tag.slug === value.tag)) {
    tagList.unshift({
      kind: failureOptions.some((t) => t.slug === value.tag) ? "failure" : "success",
      slug: value.tag,
      count: 0,
    });
  }

  const outcomeChips = outcomeOrder.map((outcome) => (
    <ToggleChip
      key={outcome}
      selected={value.outcome === outcome}
      tone={outcomeLook[outcome].tone}
      icon={outcomeLook[outcome].icon}
      onClick={() => toggle("outcome", outcome)}
    >
      {OUTCOME_FILTER_LABELS[outcome]}
    </ToggleChip>
  ));
  // Only the Year page's links set a year: there is no picker, so the chip carries a cross and goes when it is tapped.
  const yearChips = value.year
    ? [
        <ToggleChip key={value.year} selected onClick={() => toggle("year", value.year)}>
          {value.year}
          <CloseIcon size={14} weight="bold" aria-hidden />
        </ToggleChip>,
      ]
    : [];
  const materialChips = materials.map((material) => (
    <ToggleChip key={material} selected={value.material === material} onClick={() => toggle("material", material)}>
      {material}
    </ToggleChip>
  ));
  const tagChip = (tag: (typeof tagList)[number]) => (
    <ToggleChip
      key={`${tag.kind}-${tag.slug}`}
      selected={value.tag === tag.slug}
      tone={tag.kind === "failure" ? "tomato" : "basil"}
      onClick={() => toggle("tag", tag.slug)}
    >
      {tagLabel(tag.kind, tag.slug, tag.kind === "failure" ? failureOptions : successOptions)}
    </ToggleChip>
  );
  const tagChips = tagList.map(tagChip);
  const wrongChips = tagList.filter((tag) => tag.kind === "failure").map(tagChip);
  const rightChips = tagList.filter((tag) => tag.kind === "success").map(tagChip);
  const personChips = (people ?? []).map((person: Person) => (
    <ToggleChip
      key={person.username}
      selected={value.person === person.username}
      onClick={() => toggle("person", person.username)}
      className="pl-1.5"
    >
      <Avatar person={person} size="xs" decorative />
      <span className="sr-only">By </span>
      {displayName(person)}
    </ToggleChip>
  ));
  const clear = hasFilters(value) && (
    <Button variant="quiet" size="sm" icon={CloseIcon} onClick={() => onChange({})} className="self-start">
      Clear filters
    </Button>
  );

  const base: { kind: "year" | "outcome" | "material" | "tag" | "person"; chips: ReactNode[] }[] = [
    { kind: "year", chips: yearChips },
    { kind: "outcome", chips: outcomeChips },
    { kind: "material", chips: materialChips },
    ...(tags ? [{ kind: "tag" as const, chips: tagChips }] : []),
    { kind: "person", chips: personChips },
  ];
  // The chips picked when the page opened lead the phone's row, so none sits off-screen, however late the lists come.
  // They are named by the value at mount: a chip tapped now stays where it is under the thumb.
  const [opened] = useState(value);
  const leads = (kind: string, chip: ReactNode) => {
    const key = isValidElement(chip) ? String(chip.key) : "";
    if (kind === "tag") return opened.tag !== undefined && key.slice(key.indexOf("-") + 1) === opened.tag;
    return String(opened[kind as "year" | "outcome" | "material" | "person"]) === key;
  };

  if (layout === "row") {
    const picked = base.flatMap(({ kind, chips }) => chips.filter((chip) => leads(kind, chip)));
    const rest = base.map(({ kind, chips }) => chips.filter((chip) => !leads(kind, chip))).filter((g) => g.length > 0);
    // A kind with one chip left joins the one before it (or after it): a lone chip between two dividers reads as noise.
    const merged: ReactNode[][] = [];
    for (const group of rest) {
      const last = merged.at(-1);
      if (group.length === 1 && last) last.push(...group);
      else merged.push([...group]);
    }
    const [first, second] = merged;
    if (first?.length === 1 && second) merged.splice(0, 2, [...first, ...second]);
    const groups = [picked, ...merged].filter((group) => group.length > 0);
    return (
      <ChipRow label="Filters">
        {groups.map((group, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: the groups are a fixed list.
          <span key={index} className="contents">
            {index > 0 && <ChipDivider />}
            {group}
          </span>
        ))}
      </ChipRow>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {yearChips.length > 0 && <FilterGroup label="Year">{yearChips}</FilterGroup>}
      <FilterGroup label="Outcome">{outcomeChips}</FilterGroup>
      {materialChips.length > 0 && <FilterGroup label="Material">{materialChips}</FilterGroup>}
      {tags && wrongChips.length > 0 && <FilterGroup label="What went wrong">{wrongChips}</FilterGroup>}
      {tags && rightChips.length > 0 && <FilterGroup label="What went right">{rightChips}</FilterGroup>}
      {personChips.length > 0 && <FilterGroup label="Who">{personChips}</FilterGroup>}
      {clear}
    </div>
  );
}
