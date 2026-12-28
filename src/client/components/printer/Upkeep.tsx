import type { UpkeepTask } from "@shared/api";
import { comingWords, formatHours, overdueWords } from "@shared/upkeep";
import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense, useState } from "react";
import { Button } from "@/components/ui/Button";
import { FootButton } from "@/components/ui/FootButton";
import { heldHeight, useKeepHeight } from "@/components/ui/HeldPlace";
import { CheckIcon, PlusIcon } from "@/components/ui/icons";
import { Section } from "@/components/ui/Section";
import { useReadOnly } from "@/lib/read-only";
import { upkeepQuery } from "@/lib/upkeep";
import { UpkeepPlace, UpkeepSkeleton } from "./UpkeepSkeleton";

// The sheets are only needed once someone taps: they stay out of the Printer page's first load.
const DoneSheet = lazy(() => import("./UpkeepSheets").then((m) => ({ default: m.DoneSheet })));
const TaskSheet = lazy(() => import("./UpkeepSheets").then((m) => ({ default: m.TaskSheet })));

type Open = { kind: "done"; id: string } | { kind: "edit"; id: string } | { kind: "new" } | null;

/** More quiet tasks than this fold under one line. */
const QUIET_SHOWN = 3;

/**
 * What the printer needs now and then. What is due comes first, most overdue first, each saying how late it is in a
 * few words with Done right there; what is not due yet rests below as quiet rows ("in 40 h"), folded under one line
 * when there are more than a few. Tapping a name opens the task (interval, history). Nothing here nags.
 */
export function Upkeep() {
  const { data, isPending } = useQuery(upkeepQuery);
  const readOnly = useReadOnly();
  const [open, setOpen] = useState<Open>(null);
  const [folded, setFolded] = useState(false);
  const all = data?.tasks ?? [];
  const byFraction = (a: UpkeepTask, b: UpkeepTask) => b.fraction - a.fraction;
  const due = all.filter((task) => task.due).sort(byFraction);
  const quiet = all.filter((task) => !task.due).sort(byFraction);
  const current = open && open.kind !== "new" ? all.find((task) => task.id === open.id) : undefined;
  const fold = quiet.length > QUIET_SHOWN;
  const next = quiet[0];

  const done = (task: UpkeepTask) => setOpen({ kind: "done", id: task.id });
  const edit = (task: UpkeepTask) => setOpen({ kind: "edit", id: task.id });

  const keep = useKeepHeight("printer-upkeep");

  // Its last height until the answer is here too, and only what the answer draws is kept.
  if (isPending && heldHeight("printer-upkeep")) return <UpkeepPlace />;
  return (
    <div ref={isPending ? undefined : keep}>
      <Section
        id="printer-upkeep"
        title="Upkeep"
        aside={
          data && (
            <span className="text-small text-ink-faint tabular" data-testid="print-hours">
              {formatHours(data.printHours)} of printing so far
            </span>
          )
        }
      >
        {isPending ? (
          <UpkeepSkeleton />
        ) : (
          <>
            {due.length > 0 && (
              <ul className="bg-cream shadow-soft overflow-hidden rounded-lg" aria-label="Upkeep tasks">
                {due.map((task) => (
                  <li
                    key={task.id}
                    className="after:bg-hairline relative flex items-center gap-3 px-4 py-2 after:absolute after:inset-x-4 after:bottom-0 after:h-px last:after:hidden"
                  >
                    <button
                      type="button"
                      onClick={() => edit(task)}
                      className="focus-ring hover:bg-ink/4 duration-fast -mx-2 flex min-h-12 min-w-0 flex-1 flex-col justify-center rounded-md px-2 py-1 text-left transition-colors"
                    >
                      <span className="text-body text-ink truncate font-semibold">{task.name}</span>
                      <span className="text-small text-semolina-ink tabular truncate font-medium">
                        {overdueWords(task)}
                      </span>
                    </button>
                    <Button
                      variant="secondary"
                      size="sm"
                      icon={CheckIcon}
                      disabled={readOnly}
                      aria-label={`Done: ${task.name}`}
                      onClick={() => done(task)}
                    >
                      Done
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {/* Everything under the card sits on its text edge (16 px in), evenly spaced. */}
            <div className="flex flex-col gap-1 px-4">
              {due.length === 0 && next && (
                <p className="text-body text-ink-soft pb-2" data-testid="upkeep-calm">
                  Nothing due. <span className="text-ink font-semibold">{next.name}</span> is next, {comingWords(next)}.
                </p>
              )}
              {fold && (
                <FootButton open={folded} onOpen={() => setFolded(!folded)}>
                  {due.length > 0 ? `${quiet.length} more, all fine` : `All ${quiet.length} tasks, all fine`}
                </FootButton>
              )}
              {(folded || !fold) && quiet.length > 0 && (
                <ul className="flex flex-col" aria-label={due.length > 0 ? "Tasks not due yet" : "Upkeep tasks"}>
                  {quiet.map((task) => (
                    <li key={task.id} className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() => edit(task)}
                        className="focus-ring hover:bg-ink/4 duration-fast -mx-2 flex min-h-12 min-w-0 flex-1 flex-col justify-center rounded-md px-2 py-1 text-left transition-colors"
                      >
                        <span className="text-body text-ink-soft truncate">{task.name}</span>
                        <span className="text-small text-ink-faint tabular truncate">{comingWords(task)}</span>
                      </button>
                      {/* The word as well as the check: a bare tick reads as "this one is fine", not as a button. */}
                      <Button
                        variant="quiet"
                        size="sm"
                        icon={CheckIcon}
                        disabled={readOnly}
                        aria-label={`Done: ${task.name}`}
                        onClick={() => done(task)}
                      >
                        Done
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              <Button
                variant="quiet"
                size="sm"
                icon={PlusIcon}
                disabled={readOnly}
                className="-ml-3 self-start"
                onClick={() => setOpen({ kind: "new" })}
              >
                Add a task
              </Button>
            </div>
          </>
        )}
        <Suspense fallback={null}>
          {current && open?.kind === "done" && (
            <DoneSheet task={current} onOpenChange={(next) => !next && setOpen(null)} />
          )}
          {(open?.kind === "new" || (current && open?.kind === "edit")) && (
            <TaskSheet task={current ?? null} onOpenChange={(next) => !next && setOpen(null)} />
          )}
        </Suspense>
      </Section>
    </div>
  );
}
