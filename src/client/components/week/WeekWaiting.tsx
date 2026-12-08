import { gramsText } from "@shared/ledger";
import type { WeekWaiting as Waiting } from "@shared/week";
import { Link } from "@tanstack/react-router";
import { PrinterIcon, SpaghettiIcon, SpoolIcon, UpNextIcon } from "@/components/ui/icons";
import { type NameChip, NameChips } from "@/components/ui/NameChips";
import { Section } from "@/components/ui/Section";
import { buildChip, Line } from "./WeekLines";

/** True when there is anything to say. */
export const somethingWaiting = (waiting: Waiting | null): waiting is Waiting =>
  !!waiting && waiting.upNext.length + waiting.failedLast.length + waiting.low.length + waiting.upkeep.length > 0;

const ideaChip = (id: string, title: string | null): NameChip => ({
  id,
  label: title?.trim() || "Untitled",
  link: ({ className, children }) => (
    <Link to="/ideas/$ideaId" params={{ ideaId: id }} className={className}>
      {children}
    </Link>
  ),
});

/**
 * What is waiting right now, on this week's page only, one line for each kind (the builds to try again are one
 * sentence naming them as chips, not one sentence each): the queue, builds to try again, low spools, upkeep.
 */
export function WeekWaiting({ waiting }: { waiting: Waiting }) {
  const again = waiting.failedLast.length;
  return (
    <Section id="week-waiting" title="Waiting" size="overline" className="max-w-content">
      <ul className="m-0 flex list-none flex-col gap-5 p-0">
        {waiting.upNext.length > 0 && (
          <Line
            icon={UpNextIcon}
            chips={<NameChips label="Up next" items={waiting.upNext.map((idea) => ideaChip(idea.id, idea.title))} />}
          >
            Lined up to start next.
          </Line>
        )}
        {again > 0 && (
          <Line
            icon={SpaghettiIcon}
            chips={
              <NameChips
                label="Waiting for another go"
                items={waiting.failedLast.map((b) => buildChip(b.id, b.title))}
              />
            }
          >
            {again === 1 ? "One build is" : `${again} builds are`} waiting for another go after spaghetti.
          </Line>
        )}
        {waiting.low.length > 0 && (
          <Line
            icon={SpoolIcon}
            chips={
              <NameChips
                label="Spools running low"
                items={waiting.low.map((spool) => ({
                  id: spool.id,
                  label: `${spool.name}${spool.gramsLeft !== null ? `, ${gramsText(Math.max(0, spool.gramsLeft))} left` : ""}`,
                  link: ({ className, children }) => (
                    <Link to="/pantry/$spoolId" params={{ spoolId: spool.id }} className={className}>
                      {children}
                    </Link>
                  ),
                }))}
              />
            }
          >
            {waiting.low.length === 1 ? "A spool is" : `${waiting.low.length} spools are`} running low.
          </Line>
        )}
        {waiting.upkeep.length > 0 && (
          <Line
            icon={PrinterIcon}
            chips={
              <NameChips
                label="Upkeep due"
                items={waiting.upkeep.map((task) => ({
                  id: task.id,
                  label: task.name,
                  link: ({ className, children }) => (
                    <Link to="/printer" className={className}>
                      {children}
                    </Link>
                  ),
                }))}
              />
            }
          >
            The printer is due some care.
          </Line>
        )}
      </ul>
    </Section>
  );
}
