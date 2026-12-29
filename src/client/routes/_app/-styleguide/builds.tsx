import type { Part } from "@shared/api";
import type { AttemptSettings, Outcome } from "@shared/attempts";
import type { Coach } from "@shared/coach";
import { type AttemptPart, partProgress } from "@shared/parts";
import type { PhotoRead } from "@shared/photo-read";
import { livePrintProgress } from "@shared/print-progress";
import { useState } from "react";
import dragonPhoto from "@/assets/samples/dragon.svg";
import planterPhoto from "@/assets/samples/planter.svg";
import vasePhoto from "@/assets/samples/vase.svg";
import { AttemptEntry } from "@/components/builds/AttemptEntry";
import { AttemptRow } from "@/components/builds/AttemptRow";
import { AttemptTrail, type TrailAttempt } from "@/components/builds/AttemptTrail";
import { PlateParts } from "@/components/builds/attempt-sheet/PlateParts";
import { BuildSummary } from "@/components/builds/BuildSummary";
import { CoachNote, CoachSuggestions } from "@/components/builds/Coach";
import { CompareTable } from "@/components/builds/CompareTable";
import { OffTheBed } from "@/components/builds/OffTheBed";
import { OutcomeChip, OutcomePicker } from "@/components/builds/Outcome";
import { OutcomeStrip } from "@/components/builds/OutcomeStrip";
import { PhotoReadNote } from "@/components/builds/PhotoReadNote";
import { PartLine } from "@/components/builds/parts/PartsSection";
import { FileCard } from "@/components/builds/SlicerFile";
import { TagPicker } from "@/components/builds/TagPicker";
import { FileRow, FoldButton } from "@/components/ideas/ItemFiles";
import { ACTION_ROOM, ActionCard } from "@/components/ui/ActionCard";
import { Button } from "@/components/ui/Button";
import { CutName } from "@/components/ui/CutName";
import * as Icons from "@/components/ui/icons";
import { BuildsIcon } from "@/components/ui/icons";
import { NameFacts } from "@/components/ui/NameFacts";
import { PhotoRow } from "@/components/ui/PhotoRow";
import { PickPicture } from "@/components/ui/PickPicture";
import { PrintProgress, PrintProgressView } from "@/components/ui/PrintProgress";
import { Stepper } from "@/components/ui/Stepper";
import { toast } from "@/components/ui/Toast";
import type { AttemptView } from "@/lib/items";
import { Label, Panel, people, SAMPLE_COLOR, Section } from "./shared";

const MINUTE = 60 * 1000;

const sampleCoach: Coach = {
  status: "ready",
  items: [
    {
      id: "s1",
      title: "Add a brim",
      why: "The stern lifted both times.",
      settings: { brim: true },
      note: null,
      dismissed: false,
    },
    {
      id: "s2",
      title: "Warm the bed a little",
      why: "The corners curled as they cooled; 5 °C more keeps them down.",
      settings: { bedTemperature: 65 },
      note: null,
      dismissed: false,
    },
    {
      id: "s3",
      title: "Slow the outer wall to 60 mm/s",
      why: "Fine strings on the walls point at speed.",
      settings: null,
      note: "Outer wall 60 mm/s",
      dismissed: false,
    },
  ],
};

/** The sheet's block with its own little state, so the chips can be tapped here. */
function CoachSuggestionsSpecimen() {
  const [settings, setSettings] = useState<AttemptSettings>({ bedTemperature: 60 });
  const [note, setNote] = useState("");
  return (
    <CoachSuggestions
      coach={sampleCoach}
      itemId="sample"
      attemptId="sample"
      attemptNumber={2}
      label="Claude's ideas, in the sheet"
      settings={settings}
      note={note}
      onUse={(next) => {
        if (next.settings) setSettings(next.settings);
        if (next.note !== undefined) setNote(next.note);
      }}
    />
  );
}

const sampleRead = {
  status: "read",
  photoId: "p",
  outcome: "failed",
  failureTags: ["spaghetti", "bed-adhesion"],
  successNotes: [],
  reason: "Loose strands across the top half; looks like it lost adhesion early.",
} satisfies PhotoRead;

/** A print mid-way, one past its estimate, and one with no estimate to go by. */
const progressSamples = [
  { name: "Running", startedAt: Date.now() - 30 * MINUTE, estimatedMinutes: 75 },
  { name: "Due", startedAt: Date.now() - 95 * MINUTE, estimatedMinutes: 90 },
  { name: "Unknown", startedAt: Date.now() - 10 * MINUTE, estimatedMinutes: undefined },
] as const;

const sampleStrip = [
  { id: "1", number: 1, outcome: "failed", photo: { src: dragonPhoto } },
  { id: "2", number: 2, outcome: "partial", photo: { src: planterPhoto } },
  { id: "3", number: 3, outcome: "success", photo: { src: vasePhoto } },
  { id: "4", number: 4, outcome: null, offBed: true },
  { id: "5", number: 5, outcome: null },
] as const;

/** The trail with its own little state, so picking a step marks it as the open attempt. */
function TrailSpecimen({ attempts }: { attempts: TrailAttempt[] }) {
  const [selected, setSelected] = useState<string | null>(attempts[1]?.id ?? null);
  return <AttemptTrail attempts={attempts} onPick={setSelected} selected={selected} />;
}

const longStrip = Array.from({ length: 17 }, (_, index) => ({
  id: String(index + 1),
  number: index + 1,
  outcome: index % 3 === 0 ? ("failed" as const) : index % 3 === 1 ? ("partial" as const) : ("success" as const),
}));

const sampleAttempt: AttemptView = {
  id: "sample-attempt",
  itemId: "sample-build",
  number: 2,
  pending: false,
  outcome: "partial",
  printedAt: Date.now() - 26 * 60 * 60 * 1000,
  finishedAt: Date.now() - 23 * 60 * 60 * 1000,
  endedAt: null,
  suggestedFailureTag: null,
  photoRead: null,
  coach: null,
  note: "Stayed down this time, but the stern corners curled up a little.",
  failureTags: ["warping"],
  successNotes: ["great-first-layer"],
  file: null,
  parts: [],
  settings: {
    filaments: [{ type: "PLA", brand: "Bambu", colorHex: SAMPLE_COLOR, colorName: "Sunflower yellow", amsSlot: "A2" }],
    bedType: "Textured PEI Plate",
    layerHeight: 0.2,
    infillDensity: 15,
    brim: true,
    nozzleTemperature: 220,
    bedTemperature: 60,
    estimatedMinutes: 190,
    actualMinutes: 197,
  },
  changes: [
    { key: "bedType", text: "Smooth PEI → Textured PEI plate" },
    { key: "brim", text: "added a brim" },
    { key: "bedTemperature", text: "bed 55 → 60 °C" },
  ],
  createdBy: "a",
  createdVia: null,
  finishedBy: "a",
  finishedVia: null,
  createdAt: Date.now(),
  updatedAt: Date.now(),
};

/** The attempt before sampleAttempt, and the one after: three in all, with times and weights. */
const sampleBefore: AttemptView = {
  ...sampleAttempt,
  id: "sample-before",
  number: 1,
  outcome: "failed",
  failureTags: ["spaghetti"],
  successNotes: [],
  changes: [],
  settings: {
    ...sampleAttempt.settings,
    bedType: "Smooth PEI Plate",
    brim: false,
    bedTemperature: 55,
    actualMinutes: 85,
    failedAtPercent: 46,
    weightGrams: 64,
  },
};
const sampleAfter: AttemptView = {
  ...sampleAttempt,
  id: "sample-after",
  number: 3,
  outcome: "success",
  failureTags: [],
  successNotes: ["great-first-layer"],
  settings: {
    ...sampleAttempt.settings,
    chamberTemperature: 35,
    filamentDried: true,
    actualMinutes: 182,
    weightGrams: 66,
    filaments: [
      ...(sampleAttempt.settings.filaments ?? []),
      { type: "PLA", brand: "Bambu", colorHex: "#f4f1ea", colorName: "Jade white" }, // design-lint-ignore: a filament color is data
    ],
  },
};
const sampleAttempts = [sampleBefore, sampleAttempt, sampleAfter];

const sampleParts: Part[] = [
  { id: "hull", name: "Hull half", quantity: 2, position: 0 },
  { id: "deck", name: "Deck", quantity: 1, position: 1 },
  { id: "wheel", name: "Paddle wheel", quantity: 1, position: 2 },
  { id: "bins", name: "Drawer bin", quantity: 12, position: 3 },
].map((part) => ({ ...part, itemId: "sample-build", photoId: null, createdAt: 1, updatedAt: 1 }));
const sampleProgress = partProgress(sampleParts, [
  {
    outcome: "partial",
    parts: [
      { partId: "hull", count: 1 },
      { partId: "deck", count: 1 },
    ],
  },
  { outcome: null, parts: [{ partId: "wheel", count: 1 }] },
  { outcome: "success", parts: [{ partId: "bins", count: 5 }] },
]);

const sampleFile = {
  id: "sample-file",
  name: "Parametric_Stackable_Bins_Gridfinity_Compatible_42x42x21.stl",
  size: 120_000,
  stored: true,
  hasThumb: false,
  plate: 1,
  plateCount: 1,
  slicer: null,
  prefill: { estimatedMinutes: 96, weightGrams: 24.5 },
  objects: [],
  createdAt: 0,
};

function SampleFiles() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex max-w-sm flex-col gap-1">
      {open ? (
        <>
          <FileCard name={sampleFile.name} meta={["plate 1 of 1", "est. 1 h 36 min", "120 KB"]} raised />
          <FoldButton onClick={() => setOpen(false)}>Show less</FoldButton>
        </>
      ) : (
        <FileRow file={sampleFile} onOpen={() => setOpen(true)} />
      )}
    </div>
  );
}

function PickPictures() {
  const [out, setOut] = useState<number[]>([2]);
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {[1, 2].map((number) => (
        <PickPicture
          key={number}
          label={`Attempt ${number}`}
          caption={number === 1 ? "9:45 AM" : "10:49 AM"}
          outWords={out.includes(number) ? "On its own" : undefined}
          onToggle={() => setOut(out.includes(number) ? [] : [number])}
          picture={
            <span className="text-ink-faint flex items-center justify-center">
              <BuildsIcon size={22} aria-hidden />
            </span>
          }
        />
      ))}
    </div>
  );
}

export function BuildsSection() {
  const [outcome, setOutcome] = useState<Outcome | null>("failed");
  const [failureTags, setFailureTags] = useState(["spaghetti"]);
  const [fewTags, setFewTags] = useState<string[]>([]);
  const [plate, setPlate] = useState<AttemptPart[]>([{ partId: "hull", count: 1 }]);
  const [quantity, setQuantity] = useState(2);
  return (
    <Section
      id="builds"
      title="Builds & attempts"
      note="Logging an attempt next to the printer: the outcome is one big tap, tags and settings one more. A failed print is spaghetti, recorded with the same care as a success: soft tomato, never an error."
    >
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel className="flex min-w-0 flex-col gap-5">
          <Label>Parts and quantities (a build's progress, the plate's chips, the stepper)</Label>
          <ul className="flex flex-col gap-2.5">
            {sampleProgress.map((progress) => (
              <PartLine key={progress.part.id} progress={progress} />
            ))}
          </ul>
          <PlateParts parts={sampleParts} value={plate} onChange={setPlate} outcome="success" />
          <Stepper label="Quantity" value={quantity} min={1} onChange={setQuantity} />
        </Panel>
        <Panel className="flex min-w-0 flex-col gap-5">
          <Label>Outcome picker</Label>
          <OutcomePicker value={outcome} onChange={setOutcome} />
          <Label>Pick pictures: in until a tap takes one out (identical prints answered together)</Label>
          <PickPictures />
          <Label>Outcome picker with Claude's suggestion from the photo: dashed ring, no fill, never picked</Label>
          <OutcomePicker value={null} onChange={(picked) => toast.message(`Picked ${picked}`)} suggested="failed" />
          <Label>The same, with the suggestion taken: the normal picked style</Label>
          <OutcomePicker value="failed" onChange={() => undefined} suggested="failed" />
          <Label>A suggested worked, and a suggested partly</Label>
          <OutcomePicker value={null} onChange={() => undefined} suggested="success" />
          <OutcomePicker value={null} onChange={() => undefined} suggested="partial" />
          <Label>Flat outcome picker: one soft track inside a card that is already raised (the print card)</Label>
          <OutcomePicker value={null} onChange={() => undefined} size="md" flat suggested="success" />
          <OutcomePicker value="partial" onChange={() => undefined} size="md" flat />
          <PhotoReadNote read={sampleRead} />
          <PhotoReadNote read={{ ...sampleRead, status: "reading", outcome: null, reason: null, failureTags: [] }} />
          <Label>
            Claude's ideas for the next try: thinking, then under the failed attempt (dismiss is one tap, with Undo)
          </Label>
          <div className="flex flex-col gap-3">
            <CoachNote coach={{ status: "thinking", items: [] }} itemId="sample" attemptId="sample" />
            <CoachNote
              coach={sampleCoach}
              itemId="sample"
              attemptId="sample"
              label="Claude's ideas, under the attempt"
            />
          </div>
          <Label>The same in the Log attempt sheet: "Use this" fills the attempt's changes, nothing sets itself</Label>
          <CoachSuggestionsSpecimen />
          <Label>Outcome chips</Label>
          <div className="flex flex-wrap gap-2">
            <OutcomeChip outcome={null} />
            <OutcomeChip outcome={null} offTheBed />
            <OutcomeChip outcome={null} offTheBed onPhoto />
            <OutcomeChip outcome="success" />
            <OutcomeChip outcome="partial" />
            <OutcomeChip outcome="failed" />
          </div>
          <Label>Print progress: bar and ring, in three states</Label>
          <div className="flex flex-col gap-4">
            {progressSamples.map((sample) => (
              <div key={sample.name} className="flex items-center gap-4">
                <span className="text-small text-ink-faint w-20 shrink-0 font-medium">{sample.name}</span>
                <PrintProgress
                  startedAt={sample.startedAt}
                  estimatedMinutes={sample.estimatedMinutes}
                  className="flex-1"
                />
                <PrintProgress variant="ring" startedAt={sample.startedAt} estimatedMinutes={sample.estimatedMinutes} />
              </div>
            ))}
          </div>
          <p className="text-small text-ink-faint">
            Without an estimate there is no bar and no ring: the app never draws progress it can't know.
          </p>
          <Label>Printer's own progress, while the bridge is reporting</Label>
          <PrintProgressView
            progress={
              livePrintProgress(
                { percent: 47, remainingMinutes: 38, layer: 112, totalLayers: 240, at: Date.now() },
                Date.now(),
              ) ?? {
                fraction: 0.47,
                state: "running",
                label: "",
              }
            }
          />
          <p className="text-small text-ink-faint">
            "Layer 112 of 240 · 38 min left" replaces the slicer's estimate while the bridge's last report is under
            three minutes old, and quietly gives way to it again when the bridge goes silent.
          </p>
          <Label>Off the bed: stopped, no verdict yet</Label>
          <OffTheBed endedAt={Date.now() - 20 * MINUTE} onPick={(picked) => toast.message(`Opens with ${picked}`)} />
          <Label>Off the bed, with Claude's read of the photo as a hint</Label>
          <OffTheBed
            endedAt={Date.now() - 20 * MINUTE}
            photoRead={sampleRead}
            onPick={(picked) => toast.message(`Opens with ${picked}`)}
          />
          <Label>Outcome strip: dots, oldest first</Label>
          <div className="flex flex-col items-start gap-3">
            <OutcomeStrip attempts={[...sampleStrip]} />
            <OutcomeStrip attempts={longStrip} />
          </div>
          <Label>
            Attempt trail: the strip as a control on the build page (numbered photo rounds: 48 px on phones, 36 px on
            desktop)
          </Label>
          <div className="flex flex-col gap-5">
            <TrailSpecimen attempts={[...sampleStrip]} />
            <TrailSpecimen attempts={longStrip} />
          </div>
          <TagPicker
            kind="failure"
            label="Tag picker: what went wrong?"
            value={failureTags}
            onChange={setFailureTags}
            visible={6}
            suggested="spaghetti"
          />
          <TagPicker
            kind="failure"
            label="Compact, after Partly or Spaghetti: the suggested ones (picked or not), the most used, the rest behind more"
            value={fewTags}
            onChange={setFewTags}
            suggested={["stringing", "bed-adhesion"]}
            suggestedBy="claude"
            compact
          />
        </Panel>
        <div className="flex min-w-0 flex-col gap-4">
          <Label>Build summary: from the second attempt on, under the notes</Label>
          <BuildSummary attempts={sampleAttempts} photos={[]} open onPick={(id) => toast.message(`Picked ${id}`)} />
          <Label>Compare two attempts: what changed, what stayed, how it went</Label>
          <CompareTable older={sampleAttempt} newer={sampleAfter} />
          <Label>Attempt in a build's timeline</Label>
          <ol className="flex flex-col">
            <AttemptEntry
              attempt={sampleAttempt}
              photos={[]}
              person={people[1]}
              first
              last
              onOpen={() => toast.message("Opens the attempt")}
              onCompare={() => toast.message("Opens the comparison")}
            />
          </ol>
          <Label>Earlier attempts fold to rows: tap one to open it in place, the caret folds it back</Label>
          <EarlierAttempts />
          <Label>Files on a phone: a sliced file is a row, tap it to open its card, "Show less" folds it back</Label>
          <SampleFiles />
          <Label>PhotoRow: the compact row (sm, md, lg; no photo shows a tile)</Label>
          <div className="flex flex-col">
            <PhotoRow link={{ to: "/styleguide" }} photo={null} tile={<Icons.BuildsIcon size={24} />} size="md">
              <span className="min-w-0 flex-1">
                <span className="text-body text-ink block truncate font-semibold">Drawer divider</span>
                <span className="text-small text-ink-faint block truncate">Done 2 days ago · 3 attempts</span>
              </span>
            </PhotoRow>
            <PhotoRow
              link={{ to: "/styleguide" }}
              photo={null}
              tile={<Icons.FinishIcon size={22} />}
              tileClassName="bg-ink/5 text-ink-faint"
              size="sm"
            >
              <span className="text-small text-ink-faint min-w-0 flex-1">Started a build · 9:41</span>
            </PhotoRow>
            <PhotoRow
              link={{ to: "/styleguide" }}
              photo={null}
              tile={<Icons.BuildsIcon size={26} />}
              size="lg"
              align="start"
              selected
            >
              <span className="text-body text-ink min-w-0 flex-1 font-semibold">A result the keyboard is on</span>
            </PhotoRow>
          </div>
          <Label>
            CutName: one line, the end that tells it from its siblings stays; NameFacts: the facts stay whole
          </Label>
          <div className="flex max-w-80 flex-col gap-2">
            {["R10 1R2C", "R10 2R2C", "R10 1R3C"].map((end) => (
              <CutName key={end} className="text-body text-ink font-semibold">
                {`Pocket Slide Box (T1) 40x70x15 mm ${end}`}
              </CutName>
            ))}
            <NameFacts name="Headphone stand" className="text-body text-ink font-semibold">
              <span>attempt 3</span>
            </NameFacts>
            <NameFacts
              name="Headphone stand with a weighted base for over-ear headphones and a hook for the cable"
              className="text-body text-ink font-semibold"
            >
              <span>attempt 3</span>
              <span>2 days ago</span>
            </NameFacts>
          </div>
          <Label>ActionCard: a row with a button of its own, inside its card (picked here)</Label>
          <ActionCard
            selected
            action={
              <Button variant="secondary" size="sm" icon={Icons.PlayIcon} onClick={() => toast.message("Starts again")}>
                Start again
              </Button>
            }
          >
            <PhotoRow
              link={{ to: "/styleguide" }}
              photo={null}
              tile={<Icons.BuildsIcon size={26} />}
              size="lg"
              align="start"
              bare
              selected
            >
              <span className={`flex min-w-0 flex-1 flex-col gap-1.5 py-0.5 ${ACTION_ROOM.sm}`}>
                <span className="text-body text-ink font-semibold">Phone stand · attempt 2</span>
                <span className="text-small text-ink-faint">Blue PETG · 0.20 mm</span>
              </span>
            </PhotoRow>
          </ActionCard>
        </div>
      </div>
    </Section>
  );
}

/** A story's earlier attempts as rows (no photo: the outcome's tile), one opening into its card and folding back. */
function EarlierAttempts() {
  const [opened, setOpened] = useState<string | null>(null);
  return (
    <ol className="flex flex-col">
      {[sampleAttempt, sampleBefore].map((attempt) =>
        attempt.id === opened ? (
          <AttemptEntry
            key={attempt.id}
            attempt={attempt}
            photos={[]}
            person={people[1]}
            onOpen={() => toast.message("Opens the attempt")}
            onFold={() => setOpened(null)}
          />
        ) : (
          <AttemptRow
            key={attempt.id}
            attempt={attempt}
            photos={[]}
            person={people[1]}
            onExpand={() => setOpened(attempt.id)}
            onCompare={() => toast.message("Opens the comparison")}
          />
        ),
      )}
    </ol>
  );
}
