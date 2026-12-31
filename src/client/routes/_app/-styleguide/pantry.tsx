import type { Spool } from "@shared/api";
import { emptyLabelSpool, NO_LABEL } from "@shared/label-read";
import { type SpoolLike, spoolLabel } from "@shared/spools";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { EstimateLine } from "@/components/builds/Estimate";
import { FileCard, PlateThumb } from "@/components/builds/SlicerFile";
import { AmsLoadout } from "@/components/pantry/Ams";
import { BridgeLine } from "@/components/pantry/BridgeLine";
import { LabelFacts } from "@/components/pantry/LabelFacts";
import { LabelReadNote } from "@/components/pantry/LabelReadNote";
import { ReadingLine } from "@/components/pantry/ReadingLine";
import { RunningLow } from "@/components/pantry/RunningLow";
import { SpoolCard } from "@/components/pantry/SpoolCard";
import { GramsHero } from "@/components/pantry/SpoolGrams";
import { SpoolRow } from "@/components/pantry/SpoolRow";
import { WeightPicker } from "@/components/pantry/WeightPicker";
import { NapNote } from "@/components/printer/NapNote";
import { Caution, FromFileMark } from "@/components/ui/Caution";
import { Fact, FactList } from "@/components/ui/FactList";
import { NumberField, TextField } from "@/components/ui/Field";
import { FromLabel } from "@/components/ui/FromLabel";
import { RemainingMeter } from "@/components/ui/RemainingMeter";
import { SpoolColourField, type SpoolColourValue } from "@/components/ui/SpoolColourField";
import { SpoolDisc } from "@/components/ui/SpoolDisc";
import { printerQuery } from "@/lib/pantry-queries";
import { Label, Panel, SAMPLE_COLOR, Section } from "./shared";

const WHITE = "#f4f1ea"; // design-lint-ignore: a filament color is data
const BLACK = "#1d1d1f"; // design-lint-ignore: a filament color is data
const GREEN = "#00ae42"; // design-lint-ignore: a filament color is data
const SILK = "#c9a46b"; // design-lint-ignore: a filament color is data

const TEAL = "#2c8a87"; // design-lint-ignore: a filament color is data

const PURPLE_BLACK = ["#1a1a1a", "#7b2fbe"]; // design-lint-ignore: a filament color is data
const PINK_GOLD = ["#f29bc0", "#d4af37"]; // design-lint-ignore: a filament color is data
const TRI = ["#1a1a1a", "#d4af37", "#7b2fbe"]; // design-lint-ignore: a filament color is data
const WHITE_GOLD = ["#f4f1ea", "#d4af37"]; // design-lint-ignore: a filament color is data

const LABELS: SpoolLike[] = [
  { id: "a", brand: "Anycubic", material: "PLA", finish: "silk", colorName: "Black/Purple", colors: PURPLE_BLACK },
  { id: "b", brand: "SUNLU", material: "PLA+", finish: "silk", colorName: "Black/Gold/Purple", colors: TRI },
  { id: "c", brand: "Polymaker", line: "PolyTerra", material: "PLA", colorName: "Forest Green", colorHex: "#2f6b3a" }, // design-lint-ignore: a filament color is data
  { id: "d", brand: "Bambu Lab", material: "PLA", finish: "silk+", colorName: "Candy Red", colorHex: "#c8102e" }, // design-lint-ignore: a filament color is data
];

const sampleSpool: Spool = {
  id: "sample-spool",
  material: "PLA",
  brand: "Eryone",
  colorName: "Silk gold",
  colorHex: SILK,
  colors: null,
  line: null,
  finish: "silk",
  remaining: "half",
  netGrams: 1000,
  tareGrams: 250,
  gramsLeft: 420,
  gramsApproximate: true,
  weighedAt: null,
  note: "",
  driedAt: null,
  photo: null,
  slot: "A2",
  trayUuid: null,
  ...NO_LABEL,
  createdBy: "a",
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

const NOTHING_LOADED: Record<string, string> = {};

export function PantrySection() {
  // The live AMS with only its first loaded slot kept, for the partly empty state.
  const loadedSlots = useQuery(printerQuery).data?.slots ?? {};
  const first = Object.keys(loadedSlots).sort()[0];
  const firstLoaded = first ? { [first]: loadedSlots[first] as string } : NOTHING_LOADED;
  const [nozzle, setNozzle] = useState<number | undefined>(310);
  const [weight, setWeight] = useState<number | null>(1000);
  const [colourValue, setColourValue] = useState<SpoolColourValue>({ colorHex: null, colors: PINK_GOLD });
  return (
    <Section
      id="pantry"
      title="Pantry & printer"
      note="Spools are drawn as spools, in their own color (data, set inline), with a rough meter of what's left. Printer checks are a gentle semolina line, never a dialog; values from a slicer file carry a small file mark until someone changes them."
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel className="flex flex-col gap-5">
          <Label>Spool discs: sm, md, lg, xl, and an empty slot</Label>
          <div className="flex flex-wrap items-end gap-4">
            <SpoolDisc color={SILK} size="sm" />
            <SpoolDisc color={TEAL} size="md" />
            <SpoolDisc color={SAMPLE_COLOR} size="lg" />
            <SpoolDisc color={SILK} size="xl" />
            <SpoolDisc empty size="lg" />
          </div>
          <Label>Rim: white and black show up on any surface (switch the theme to see both)</Label>
          <div className="flex flex-wrap items-center gap-4">
            {[WHITE, BLACK, GREEN].map((color) => (
              <div key={color}>
                <span className="bg-paper flex items-center gap-2 rounded-lg p-3">
                  <SpoolDisc color={color} size="md" />
                  <SpoolDisc color={color} size="xl" />
                </span>
              </div>
            ))}
          </div>
          <Label>
            Dual color and tri-color: a co-extruded silk is drawn as even slices of the wound filament, a hard split on
            a slant (never a rainbow); stored as its colors, with no single colour to match
          </Label>
          <div className="flex flex-wrap items-end gap-4">
            <SpoolDisc colors={PURPLE_BLACK} size="sm" />
            <SpoolDisc colors={PURPLE_BLACK} size="md" />
            <SpoolDisc colors={PINK_GOLD} size="lg" />
            <SpoolDisc colors={TRI} size="xl" />
            <SpoolDisc colors={TRI} size="md" />
          </div>
          <Label>Their rim, on both surfaces (a black stripe needs it in dark mode, a white one in light)</Label>
          <div className="bg-paper flex flex-wrap items-center gap-4 rounded-lg p-3">
            <SpoolDisc colors={PURPLE_BLACK} size="lg" />
            <SpoolDisc colors={WHITE_GOLD} size="lg" />
          </div>
          <Label>Picking a color: one, or two or three in order, the common colors one tap each</Label>
          <SpoolColourField value={colourValue} onChange={setColourValue} />
          <Label>Named as the label reads, with how many colors</Label>
          <ul className="text-small flex flex-col gap-1">
            {LABELS.map((spool) => (
              <li key={spoolLabel(spool)} className="flex items-center gap-2.5">
                <SpoolDisc color={spool.colorHex} colors={spool.colors} size="sm" />
                {spoolLabel(spool)}
              </li>
            ))}
          </ul>
          <Label>Fill: three fifths of a square parent</Label>
          <div className="flex flex-wrap gap-3">
            {[SILK, WHITE, BLACK].map((color) => (
              <span key={color} className="bg-ink/3 grid size-28 place-items-center rounded-lg">
                <SpoolDisc color={color} size="fill" />
              </span>
            ))}
          </div>
          <Label>What's left</Label>
          <div className="flex flex-wrap gap-4">
            <RemainingMeter remaining="full" showLabel />
            <RemainingMeter remaining="half" showLabel />
            <RemainingMeter remaining="low" showLabel />
            <RemainingMeter remaining="empty" showLabel />
          </div>
          <Label>With grams (the level follows them)</Label>
          <div className="flex flex-wrap gap-4">
            <RemainingMeter remaining="full" gramsLeft={870} showLabel />
            <RemainingMeter remaining="half" gramsLeft={420} showLabel />
            <RemainingMeter remaining="low" gramsLeft={40} showLabel />
          </div>
          <Label>A printer check, and a value from a slicer file</Label>
          <NumberField
            size="sm"
            label="Nozzle"
            mark={<FromFileMark />}
            suffix="°C"
            value={nozzle}
            onChange={setNozzle}
            caution={nozzle !== undefined && nozzle > 300 ? "The X2D's nozzles top out at 300 °C." : undefined}
            className="max-w-48"
          />
          <Caution>TPU doesn't feed well through the AMS: the external spool is safer.</Caution>
          <Label>Not enough for this print: advice, never a block</Label>
          <Caution>Sunflower yellow has about 40 g left; this plate needs 66 g.</Caution>
          <Label>What a spool held when new</Label>
          <WeightPicker value={weight} onChange={setWeight} />
          <Label>Grams left, the spool page's figure</Label>
          <GramsHero spool={sampleSpool} onWeigh={() => undefined} onSetWeight={() => undefined} />
          <Label>Read from a label: the quiet mark on a value Claude filled in, until it is touched</Label>
          <div className="flex flex-col gap-3">
            <TextField size="sm" label="Brand" mark={<FromLabel />} readOnly value="Bambu Lab" className="max-w-64" />
            <LabelFacts
              value={{
                diameterMm: 1.75,
                nozzleTempMin: 190,
                nozzleTempMax: 230,
                bedTempMin: 45,
                bedTempMax: 65,
                dryTempC: 55,
                dryHours: 8,
                productCode: "10100",
              }}
              onChange={() => undefined}
              mark={() => <FromLabel />}
            />
          </div>
          <Label>While it reads, when no label could be read, and when the photo has several</Label>
          <div className="flex flex-col gap-3">
            <ReadingLine />
            <LabelReadNote
              readOnly={false}
              spool={{ ...sampleSpool, labelRead: { status: "unreadable", photoId: "p", spools: [] } }}
            />
            <LabelReadNote
              readOnly={false}
              spool={{
                ...sampleSpool,
                labelRead: {
                  status: "multiple",
                  photoId: "p",
                  spools: [
                    {
                      ...emptyLabelSpool(),
                      brand: "Bambu Lab",
                      material: "PLA",
                      finish: "basic",
                      colorName: "Jade white",
                      colorHex: WHITE,
                      netGrams: 1000,
                    },
                    {
                      ...emptyLabelSpool(),
                      brand: "Bambu Lab",
                      material: "PETG",
                      finish: "HF",
                      colorName: "Black",
                      colorHex: BLACK,
                      netGrams: 1000,
                    },
                  ],
                },
              }}
            />
          </div>
          <Label>Running low (phones say "Share list")</Label>
          <RunningLow
            demo
            low={[
              { spool: { ...sampleSpool, gramsLeft: 40, remaining: "low" }, needs: 66 },
              {
                spool: {
                  ...sampleSpool,
                  id: "sample-3",
                  colorName: "Teal",
                  colorHex: TEAL,
                  gramsLeft: 0,
                  remaining: "empty",
                },
                needs: null,
              },
            ]}
          />
        </Panel>
        <div className="flex flex-col gap-4">
          <Label>A spool in the pantry</Label>
          <ul className="grid grid-cols-2 gap-3 md:grid-cols-2">
            <SpoolCard spool={sampleSpool} draggable={false} />
            <SpoolCard
              spool={{
                ...sampleSpool,
                id: "sample-reading",
                colorName: null,
                colorHex: null,
                brand: null,
                finish: null,
                slot: null,
                labelRead: { status: "reading", photoId: "p", spools: [] },
              }}
              draggable={false}
            />
            <SpoolCard
              spool={{
                ...sampleSpool,
                id: "sample-2",
                colorName: "Teal",
                colorHex: TEAL,
                material: "PETG",
                brand: "Polymaker",
                finish: null,
                remaining: "low",
                slot: null,
              }}
              draggable={false}
            />
          </ul>
          <Label>The pantry as a list (desktop): low first, empty last, no header row</Label>
          <ul className="bg-cream shadow-soft overflow-hidden rounded-lg">
            <SpoolRow
              draggable={false}
              spool={{ ...sampleSpool, id: "row-1", remaining: "low", driedAt: Date.now() - 12 * 24 * 3_600_000 }}
            />
            <SpoolRow
              draggable={false}
              spool={{ ...sampleSpool, id: "row-2", colorName: "Teal", colorHex: TEAL, finish: null, slot: null }}
            />
            <SpoolRow
              draggable={false}
              spool={{
                ...sampleSpool,
                id: "row-3",
                colorName: "Jade white",
                colorHex: WHITE,
                slot: null,
                remaining: "empty",
              }}
            />
          </ul>
          <Label>A slicer file on an attempt, and how long it took</Label>
          <FileCard name="desk-clips.gcode.3mf" meta={["plate 1 of 2", "est. 1 h 12 min", "14 KB"]} download="#" />
          <EstimateLine estimated={72} actual={78} />
          <div className="flex gap-2">
            <PlateThumb alt="" className="size-16" />
          </div>
        </div>
      </div>
      <Label>The AMS as it is loaded here (live): bays are columns below lg, rows from lg</Label>
      <AmsLoadout readOnly className="md:max-w-3xl" />
      <Label>
        Partly empty (only the first spool loaded here): every slot keeps its place, the empty ones quiet (a faint label
        and a plus that open the slot; read-only here, so no plus and the external holder says "Empty"; live, it is one
        quiet "External · + Load" line)
      </Label>
      <AmsLoadout readOnly slots={firstLoaded} className="md:max-w-3xl" />
      <Label>Nothing loaded: the unit with four quiet slots (live, with one pasta line under them)</Label>
      <AmsLoadout readOnly slots={NOTHING_LOADED} className="md:max-w-3xl" />
      <Label>Under the Printer page's bridge line, when its Mac naps while it prints: the steps folded</Label>
      <NapNote className="max-w-md" />
      <Label>The printer bridge, in one quiet line: connected, no printer, last heard, not set up</Label>
      <div className="flex flex-col gap-2">
        {[
          { lastSeenAt: Date.now(), printerState: "idle" as const },
          { lastSeenAt: Date.now(), printerState: "offline" as const },
          { lastSeenAt: Date.now() - 3 * 60 * 60 * 1000, printerState: "idle" as const },
        ].map((status) => (
          <BridgeLine
            key={`${status.printerState}-${status.lastSeenAt > Date.now() - 60_000}`}
            status={{ ...status, progress: null, unknownTrays: [] }}
          />
        ))}
        <BridgeLine status={null} />
      </div>
      <p className="text-small text-ink-faint md:max-w-3xl">
        A tray the bridge can't match to a spool shows on its slot as "Which spool?" with what the printer sees; tapping
        it opens the slot's spool picker, as for any slot.
      </p>
      <Panel className="flex max-w-md flex-col gap-3">
        <Label>FactList: label and value rows, apart by space (the machine card on the Printer page)</Label>
        <FactList>
          <Fact label="Build volume">256 × 256 × 260 mm</Fact>
          <Fact label="Both nozzles">about 235 × 256 × 256 mm</Fact>
          <Fact label="Max heat">nozzle 300 °C · bed 120 °C · chamber 65 °C</Fact>
        </FactList>
      </Panel>
    </Section>
  );
}
