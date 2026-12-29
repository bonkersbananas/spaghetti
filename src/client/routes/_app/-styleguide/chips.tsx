import { Link } from "@tanstack/react-router";
import { useState } from "react";
import dragon from "@/assets/samples/dragon.svg";
import { Chip, MoreChip, ToggleChip } from "@/components/ui/Chip";
import { ClaudeLine } from "@/components/ui/ClaudeLine";
import * as Icons from "@/components/ui/icons";
import { ChipThumb, type NameChip, NameChips, nameLink } from "@/components/ui/NameChips";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Swatch } from "@/components/ui/Swatch";
import { toast } from "@/components/ui/Toast";
import { ValueChip } from "@/components/ui/ValueChip";
import { Label, Panel, Section } from "./shared";

const PHOTO = "#c9b8a6"; // design-lint-ignore: sample data, a photo's average colour
const FILAMENT = "#f0b323"; // design-lint-ignore: sample data, a filament's colour

const names = [
  "Tugboat",
  "Cable comb",
  "Soap dish",
  "Jar lid tags",
  "Phone stand",
  "Drawer divider",
  "Plant label",
].map(
  (label): NameChip => ({
    id: label,
    label,
    lead: label !== "Plant label" ? <ChipThumb src={dragon} color={PHOTO} /> : <Swatch color={FILAMENT} />,
    link: ({ className, children }) => (
      <Link to="/styleguide" className={className}>
        {children}
      </Link>
    ),
  }),
);

export function ChipSection() {
  const [selected, setSelected] = useState("PLA");
  const [tags, setTags] = useState(["warping"]);
  const [filter, setFilter] = useState<"model" | "design" | null>("model");
  const [status, setStatus] = useState<string[]>(["up"]);
  return (
    <Section id="chips" title="Chips" note="Labels for status and materials; toggle chips for filters.">
      <Panel className="flex flex-col gap-5">
        <div className="flex flex-wrap gap-2">
          <Chip>Idea</Chip>
          <Chip tone="semolina" icon={Icons.ClockIcon}>
            Printing
          </Chip>
          <Chip tone="basil" icon={Icons.CheckIcon}>
            Worked
          </Chip>
          <Chip tone="tomato" icon={Icons.WarningIcon}>
            Spaghetti
          </Chip>
          <Chip icon={Icons.LayersIcon}>0.2 mm</Chip>
          <Chip icon={Icons.TemperatureIcon}>220 °C</Chip>
          {/* In a small tile's corner: smaller on a phone. */}
          <Chip corner tone="semolina" className="tabular self-center">
            A1
          </Chip>
        </div>
        <div className="flex flex-wrap gap-2">
          {["PLA", "PETG", "TPU", "ABS"].map((m) => (
            <ToggleChip key={m} selected={selected === m} onClick={() => setSelected(m)}>
              {m}
            </ToggleChip>
          ))}
        </div>
        <Label>
          Name chips (`NameChips`): several things a sentence counts ("Worked on 7 builds"), as pills under it, in
          `ink`. A build or idea starts with its cover as a small round picture (`ChipThumb`: the thumb size, loaded
          lazily), a spool with its `Swatch`, so a pill reads as a place to go and not as a tag. Four show; the rest are
          the row's last chip, "3 more" (`MoreChip`), which opens them in place and moves the focus to the first one it
          added (never for two or fewer). One name alone is not a pill: it is a calm `nameLink` in its sentence, ending
          with its full stop.
        </Label>
        <div className="max-w-content">
          <p className="text-body text-ink-soft mb-2.5">Worked on 7 builds and finished 2.</p>
          <NameChips label="Builds of the week" items={names} />
          <p className="text-body text-ink-soft mt-5">
            Worked on{" "}
            <Link to="/styleguide" className={nameLink}>
              Tugboat
            </Link>
            .
          </p>
        </div>
        <Label>
          Value chips (`ValueChip`): a setting as an editable value, a pencil at its end and a ring while its field is
          open; semolina when it differs from where it started (the attempt sheet's "Trying something different?")
        </Label>
        <div className="flex flex-wrap gap-1.5">
          <ValueChip>Bambu PETG</ValueChip>
          <ValueChip>0.20 mm layers</ValueChip>
          <ValueChip changed>Nozzle 250 °C</ValueChip>
          <ValueChip open>Bed 65 °C</ValueChip>
        </div>
        <Label>
          Quiet toggle chips (`appearance="quiet"`), for a filter that must sit in running text: words and a count at
          rest, the picked chip's ink pill once picked
        </Label>
        <div className="flex flex-wrap items-baseline gap-x-5">
          <SectionHeading id="styleguide-quiet-chips">The rest</SectionHeading>
          {/* biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form fieldset. */}
          <div role="group" aria-label="Filter ideas" className="-ml-2.5 flex flex-wrap items-baseline">
            <ToggleChip
              appearance="quiet"
              selected={filter === "model"}
              count={3}
              onClick={() => setFilter(filter === "model" ? null : "model")}
            >
              Has a model
            </ToggleChip>
            <ToggleChip
              appearance="quiet"
              selected={filter === "design"}
              count={12}
              onClick={() => setFilter(filter === "design" ? null : "design")}
            >
              Needs designing
            </ToggleChip>
          </div>
        </div>
        <Label>
          Quiet status toggles (`appearance="quiet"` with a tone), on an idea: words at rest, the tone's soft fill when
          on. Ink is for a picked filter only
        </Label>
        <div className="-ml-2.5 flex flex-wrap items-center gap-1">
          <ToggleChip
            appearance="quiet"
            tone="semolina"
            icon={Icons.UpNextIcon}
            selected={status.includes("up")}
            onClick={() => setStatus(status.includes("up") ? status.filter((x) => x !== "up") : [...status, "up"])}
          >
            Up next
          </ToggleChip>
          <ToggleChip
            appearance="quiet"
            tone="tomato"
            icon={Icons.WishIcon}
            selected={status.includes("wish")}
            onClick={() =>
              setStatus(status.includes("wish") ? status.filter((x) => x !== "wish") : [...status, "wish"])
            }
          >
            My wishlist
          </ToggleChip>
        </div>
        <Label>Claude's marks: one quiet line, a sparkle first</Label>
        <div className="flex flex-col gap-2">
          <ClaudeLine working>Looking at the photo…</ClaudeLine>
          <ClaudeLine working>Naming…</ClaudeLine>
          <ClaudeLine>Drafted by Claude from MakerWorld</ClaudeLine>
        </div>
        <Label>Toned toggle chips, for tags</Label>
        <div className="flex flex-wrap gap-2">
          {["warping", "stringing"].map((tag) => (
            <ToggleChip
              key={tag}
              tone="tomato"
              selected={tags.includes(tag)}
              onClick={() => setTags(tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag])}
            >
              {tag === "warping" ? "Warping" : "Stringing"}
            </ToggleChip>
          ))}
          <ToggleChip tone="basil" selected>
            Great first layer
          </ToggleChip>
          <ToggleChip tone="semolina" selected icon={Icons.DriedIcon}>
            Dried
          </ToggleChip>
          {/* After the choices, the way to write one: a hairline, no fill. */}
          <ToggleChip appearance="add" icon={Icons.PlusIcon}>
            Add your own
          </ToggleChip>
        </div>
        <Label>
          Suggested (Claude's, or the printer's "· printer"): unpicked, the suggested outcome tile's dashed ring;
          picked, like any picked tag
        </Label>
        <div className="flex flex-wrap gap-2">
          <ToggleChip tone="tomato" selected={false} suggested>
            Bed adhesion<span className="font-normal"> · suggested</span>
          </ToggleChip>
          <ToggleChip tone="tomato" selected suggested>
            Stringing<span className="font-normal"> · suggested</span>
          </ToggleChip>
          <ToggleChip tone="tomato" selected suggested>
            Spaghetti<span className="font-normal"> · printer</span>
          </ToggleChip>
          <ToggleChip tone="basil" selected={false} suggested>
            Nice surface<span className="font-normal"> · suggested</span>
          </ToggleChip>
        </div>
        <Label>Someone's own sentence: it wraps, a soft box on two lines, never wider than its row</Label>
        <div className="flex flex-wrap gap-2">
          <Chip tone="tomato">The corner nearest the door lifted a little after the first hour</Chip>
          <Chip tone="tomato">Warping</Chip>
          <ToggleChip tone="tomato" selected>
            Tiny gaps across the lid where the two colours meet, only on the left side
          </ToggleChip>
        </div>
        <Label>More: a control after a cut-short row, not one more chip</Label>
        <div className="flex flex-wrap gap-2">
          <ToggleChip tone="tomato" selected={false}>
            Warping
          </ToggleChip>
          <MoreChip hidden={15} onClick={() => toast.message("Opens the rest")} />
        </div>
      </Panel>
    </Section>
  );
}
