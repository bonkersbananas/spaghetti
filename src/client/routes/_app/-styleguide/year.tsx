import { MonthBars } from "@/components/insights/MonthBars";
import { RateRows } from "@/components/insights/RateRows";
import { type YearEnd, YearEnds } from "@/components/insights/YearEnds";
import { StepNav } from "@/components/ui/StepNav";
import { Panel, Section } from "./shared";

const months = [
  [0, 1, 0],
  [3, 0, 1],
  [6, 1, 2],
  [9, 2, 1],
  [12, 1, 3],
  [8, 0, 2],
  [4, 1, 0],
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0],
  [0, 0, 0],
].map(([success = 0, partial = 0, failed = 0], month) => ({ month, success, partial, failed }));

const end = (id: string, title: string, note: string, outcome: string, day: number): YearEnd => ({
  item: {
    id,
    title,
    note,
    stage: "building",
    photos: [],
    files: [],
    attempts: [],
    coverPhotoId: null,
    linkTitle: null,
  },
  attempt: { id, outcome, printedAt: new Date(2026, 10, day).getTime(), file: null },
});

export function YearSection() {
  return (
    <Section
      id="year"
      title="Year so far"
      note="The year as large figures and sentences, with three quiet components: YearEnds (the year's first and last print, side by side, from ten prints on), MonthBars (stacked outcome colors, counts above the bars, no legend) and RateRows (a basil bar and its figure in words). StepNav is the Previous and Next of the years and the weeks."
    >
      <Panel>
        <StepNav
          label="Years"
          at={2027}
          previous={() => {}}
          next={() => {}}
          previousText={{ label: "2026", name: "Previous year, 2026" }}
          nextText={{ label: "2028", name: "Next year, 2028" }}
          previousShortcut="yearPrevious"
          nextShortcut="yearNext"
        />
      </Panel>
      <div className="grid min-w-0 gap-6 md:grid-cols-2">
        <Panel>
          <YearEnds
            first={end("first", "Towel hook", "For the bathroom door.", "failed", 14)}
            last={end("last", "Drawer bins, 42 mm grid", "Six small ones for the screws.", "success", 28)}
            between={43}
            finished
          />
        </Panel>
        <Panel className="flex min-w-0 flex-col gap-3">
          <MonthBars months={months} through={6} />
        </Panel>
        <Panel className="flex min-w-0 flex-col gap-3">
          <RateRows
            rows={[
              { label: "PLA", total: 31, worked: 26, percent: 84 },
              { label: "PETG", total: 12, worked: 7, percent: 58 },
              { label: "TPU", total: 2, worked: 1, percent: 50 },
            ]}
          />
        </Panel>
      </div>
    </Section>
  );
}
