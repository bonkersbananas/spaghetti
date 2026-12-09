import type { Item, Spool } from "@shared/api";
import { DEFAULT_PRINTER } from "@shared/spools";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { BuildCard } from "@/components/builds/BuildCard";
import { PrintingCard } from "@/components/builds/PrintingCard";
import { ToAnswerRow } from "@/components/builds/ToAnswerRow";
import { NowPrintingCard } from "@/components/shell/NowPrinting";
import { BackBurner } from "@/components/today/BackBurner";
import { InThePrinter } from "@/components/today/InThePrinter";
import { PickUpAgain } from "@/components/today/PickUpAgain";
import { ClockIcon, CommentIcon } from "@/components/ui/icons";
import { QuietRowContent, quietRowClass } from "@/components/ui/QuietRow";
import { Reflow } from "@/components/ui/Reflow";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import type { ItemView } from "@/lib/items";
import { attempt, item, photo, planFile, useSamplePictures } from "./journal";
import { Label, Panel, people, SAMPLE_COLOR, Section } from "./shared";

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const now = Date.now();

/** An item as the app's lists show it: numbered attempts, nothing pending. */
const view = (source: Item): ItemView => ({
  ...source,
  pending: false,
  attempts: source.attempts.map((entry, index) => ({ ...entry, file: entry.file, number: index + 1, pending: false })),
});

const withAttempts = (source: Item, attempts: Item["attempts"]): ItemView => view({ ...source, attempts });

const running = withAttempts(
  item("sample-today-running", { title: "Bath tugboat for Mila", photos: [photo("sample-tugboat-photo", null)] }),
  [
    attempt("sample-today-running-1", "sample-today-running", {
      outcome: null,
      finishedAt: null,
      finishedBy: null,
      printedAt: now - 52 * MINUTE,
      settings: {
        filaments: [{ type: "PLA", brand: "Bambu", colorHex: SAMPLE_COLOR, colorName: "Sunflower yellow" }],
        estimatedMinutes: 190,
      },
    }),
  ],
);
const due = withAttempts(item("sample-today-due", { title: "Desk cable clips" }), [
  attempt("sample-today-due-1", "sample-today-due", {
    outcome: null,
    finishedAt: null,
    finishedBy: null,
    printedAt: now - 95 * MINUTE,
    file: planFile,
    settings: {
      filaments: [{ type: "PLA", brand: "Bambu", colorHex: "#00ae42", colorName: "Bambu green" }], // design-lint-ignore: a filament color is data
      estimatedMinutes: 72,
    },
  }),
]);

/** Two prints the printer saw stop that nobody has answered (the oldest first in the row). */
const offTheBed = [due, running].map((source, index) =>
  withAttempts(source, [
    {
      ...source.attempts[0],
      id: `${source.attempts[0]?.id}-off`,
      endedAt: now - (index + 1) * HOUR,
    } as Item["attempts"][number],
  ]),
);

const waiting = [
  withAttempts(
    item("sample-wait-1", { title: "Cable chain", photos: [photo("sample-dragon-photo", "sample-wait-1a")] }),
    [
      attempt("sample-wait-1a", "sample-wait-1", {
        outcome: "failed",
        failureTags: ["warping"],
        printedAt: now - 3 * DAY,
        finishedAt: now - 3 * DAY + HOUR,
      }),
    ],
  ),
  withAttempts(item("sample-wait-2", { title: "Hook for the desiccant bag" }), [
    attempt("sample-wait-2a", "sample-wait-2", {
      outcome: "partial",
      printedAt: now - 5 * DAY,
      finishedAt: now - 5 * DAY,
    }),
    attempt("sample-wait-2b", "sample-wait-2", {
      outcome: "success",
      printedAt: now - 2 * DAY,
      finishedAt: now - 2 * DAY,
    }),
  ]),
  withAttempts(item("sample-wait-3", { title: "Spare knob" }), []),
];

const spool = (id: string, colorName: string, colorHex: string, remaining: Spool["remaining"]): Spool =>
  ({
    id,
    material: "PLA",
    brand: "Bambu",
    colorName,
    colorHex,
    remaining,
    finish: null,
    note: "",
  }) as unknown as Spool;

const spools = [
  spool("s1", "Jade white", "#f4f1ea", "full"), // design-lint-ignore: a filament color is data
  spool("s2", "Sunflower yellow", SAMPLE_COLOR, "low"),
  spool("s3", "Black", "#1d1d1f", "empty"), // design-lint-ignore: a filament color is data
  spool("s4", "Bambu green", "#00ae42", "half"), // design-lint-ignore: a filament color is data
];

const oldPhotoIdea = view(
  item("sample-old-photo", {
    stage: "idea",
    title: "Articulated dragon",
    photos: [photo("sample-dragon-photo", null)],
    createdAt: now - 80 * DAY,
  }),
);
const oldIdea = view(
  item("sample-old-idea", {
    stage: "idea",
    title: null,
    note: "Replacement knob for the oven, 6 mm D-shaft. Measure the old one before it breaks completely.",
    createdAt: now - 36 * DAY,
  }),
);

export function TodaySection() {
  const ready = useSamplePictures();
  const [alex, sam] = people;
  const [burner, setBurner] = useState<"note" | "photo">("note");
  return (
    <Section
      id="today"
      title="Today"
      note="The front door: what is printing, where to pick up again, what is loaded and one old idea to look at again. Each block is drawn only when it has something to say, and the only card title in Fraunces is the print on the bed."
    >
      {ready && (
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="flex min-w-0 flex-col gap-4">
            <Label>
              PrintingCard: on the bed, and once it should be done (compact on phones: every print after the first). On
              Builds from lg a lone print is this row on the In progress grid's columns, its picture half the card at
              4:3; two or more sit across with their pictures on top
            </Label>
            <PrintingCard item={running} attempt={running.attempts[0] as ItemView["attempts"][number]} person={alex} />
            <PrintingCard item={due} attempt={due.attempts[0] as ItemView["attempts"][number]} person={sam} compact />
            {/* Phones only: from md a PrintingCard is the row of Today and Builds. */}
            <div className="flex flex-col gap-4 md:hidden">
              <Label>
                In the phone Journal's sideways row (three prints or more): the short picture and every part on one
                line, so each card ends where its own words end
              </Label>
              <div className="no-scrollbar -mx-5 flex items-start gap-3 overflow-x-auto px-5 py-2">
                <div className="w-[85%] shrink-0">
                  <PrintingCard
                    item={running}
                    attempt={running.attempts[0] as ItemView["attempts"][number]}
                    person={alex}
                    compact
                    lead="short"
                    inRow
                  />
                </div>
                <div className="w-[85%] shrink-0">
                  <PrintingCard
                    item={due}
                    attempt={due.attempts[0] as ItemView["attempts"][number]}
                    person={sam}
                    compact
                    lead="short"
                    inRow
                  />
                </div>
              </div>
            </div>
            <Label>The sidebar's now-printing card</Label>
            <div className="w-60">
              <NowPrintingCard item={running} attempt={running.attempts[0] as ItemView["attempts"][number]} />
            </div>
            <Label>
              ToAnswerRow: prints off the bed waiting for "how did it go?" as one row on a phone's lists (Builds, the
              pictures a stack, one tap opens the answer sheet on the oldest), here with one and with two
            </Label>
            <div className="flex w-full max-w-sm flex-col gap-3">
              <ToAnswerRow
                prints={offTheBed
                  .slice(0, 1)
                  .map((entry) => ({ item: entry, attempt: entry.attempts[0] as ItemView["attempts"][number] }))}
              />
              <ToAnswerRow
                prints={offTheBed.map((entry) => ({
                  item: entry,
                  attempt: entry.attempts[0] as ItemView["attempts"][number],
                }))}
              />
            </div>
            <Label>
              BuildCard: Builds' In progress grid, under On the bed (the same PrintingCards, BedCards): the last outcome
              over the photo, the first failure tag under the title
            </Label>
            <ul className="grid grid-cols-2 gap-3 md:gap-5" aria-label="In progress specimen">
              <Reflow>
                {waiting.slice(0, 2).map((build) => (
                  <BuildCard key={build.id} item={build} person={alex} />
                ))}
              </Reflow>
            </ul>
          </div>
          <div className="flex min-w-0 flex-col gap-8">
            <Panel className="flex flex-col gap-8">
              <PickUpAgain builds={waiting} />
              <InThePrinter
                setup={DEFAULT_PRINTER}
                slots={{ A1: "s1", A2: "s2", A3: "s3", Ext: "s4" }}
                spools={spools}
              />
            </Panel>
            <Label>On the back burner: a note or a photo</Label>
            <Panel className="flex flex-col gap-6">
              {/* One at a time: both would be two landmarks of the same name, which the axe test refuses. */}
              <SegmentedControl
                label="Back burner specimen"
                labelHidden
                options={[
                  { value: "note", label: "A note" },
                  { value: "photo", label: "A photo" },
                ]}
                value={burner}
                onChange={setBurner}
                className="w-56"
              />
              {burner === "note" ? (
                <BackBurner idea={oldIdea} person={alex} />
              ) : (
                <BackBurner idea={oldPhotoIdea} person={sam} />
              )}
            </Panel>
            <Label>Quiet rows: what the printer needs, what someone wrote</Label>
            <Panel className="flex flex-col gap-1">
              <Link to="/printer" className={quietRowClass}>
                <QuietRowContent icon={ClockIcon}>
                  <span className="text-ink font-semibold">Clean the build plate: 19 days overdue</span>
                  <span className="text-ink-faint">. 1 more due</span>
                </QuietRowContent>
              </Link>
              <Link to="/today" className={quietRowClass}>
                <QuietRowContent icon={CommentIcon} iconClassName="text-tomato-ink">
                  <span className="text-ink font-semibold">Sam on Desk tidy-up</span>
                  <span>: Yes, 42 mm. Blue PETG if there's still some left?</span>
                </QuietRowContent>
              </Link>
            </Panel>
          </div>
        </div>
      )}
    </Section>
  );
}
