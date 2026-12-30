import { gramsText } from "@shared/ledger";
import type { WeekWaiting as Waiting, WeekCover } from "@shared/week";
import { Link } from "@tanstack/react-router";
import { PrinterIcon, SpaghettiIcon, SpoolIcon, UpNextIcon } from "@/components/ui/icons";
import { type NameChip, NameChips, nameLink } from "@/components/ui/NameChips";
import { Section } from "@/components/ui/Section";
import { Swatch } from "@/components/ui/Swatch";
import { ItemLink, itemChip, Line } from "./WeekLines";

/** True when there is anything to say. */
export const somethingWaiting = (waiting: Waiting | null): waiting is Waiting =>
  !!waiting && waiting.upNext.length + waiting.failedLast.length + waiting.low.length + waiting.upkeep.length > 0;

const name = (title: string | null) => title?.trim() || "Untitled";
/** "Clean the build plate" reads on in a sentence as "clean the build plate"; "AMS dryer check" keeps its capitals. */
const lower = (text: string) => (/^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text);

/** The sentence's chores: up to three by name, past that two and how many more (the Printer page has them all). */
const chores = (names: string[]) =>
  // The comma before "and": a chore may hold an "and" of its own ("clean the nozzle and wiper").
  names.length > 3 ? `${names.slice(0, 2).join(", ")}, and ${names.length - 2}\u00A0more` : names.join(", ");

/**
 * What is waiting right now, on this week's page only, one line for each kind: the queue ("Up next", the app's own
 * name for it), builds to try again, low spools, upkeep. Several names are chips under the sentence, one is a link in
 * it, and upkeep is one sentence that links to the Printer page.
 */
export function WeekWaiting({ waiting, covers }: { waiting: Waiting; covers: Record<string, WeekCover> }) {
  const [oneIdea] = waiting.upNext;
  const [oneBuild] = waiting.failedLast;
  const [oneSpool] = waiting.low;
  const left = (grams: number | null) =>
    grams === null ? "" : grams <= 0 ? ", empty" : `, about ${gramsText(grams)} left`;
  const spoolLink = ({ className, children }: { className: string; children: React.ReactNode }, id: string) => (
    <Link to="/pantry/$spoolId" params={{ spoolId: id }} className={className}>
      {children}
    </Link>
  );
  return (
    <Section id="week-waiting" title="Waiting" size="overline" className="max-w-content">
      <ul className="m-0 flex list-none flex-col gap-5 p-0">
        {waiting.upNext.length === 1 && oneIdea && (
          <Line icon={UpNextIcon}>
            Up next:{" "}
            <ItemLink id={oneIdea.id} stage="idea">
              {name(oneIdea.title)}
            </ItemLink>
            .
          </Line>
        )}
        {waiting.upNext.length > 1 && (
          <Line
            icon={UpNextIcon}
            chips={
              <NameChips
                label="Up next"
                items={waiting.upNext.map((idea) => itemChip(idea.id, "idea", name(idea.title), covers[idea.id]))}
              />
            }
          >
            {waiting.upNext.length} ideas are up next.
          </Line>
        )}
        {waiting.failedLast.length === 1 && oneBuild && (
          <Line icon={SpaghettiIcon}>
            <ItemLink id={oneBuild.id} stage="building">
              {name(oneBuild.title)}
            </ItemLink>{" "}
            is waiting for another go after spaghetti.
          </Line>
        )}
        {waiting.failedLast.length > 1 && (
          <Line
            icon={SpaghettiIcon}
            chips={
              <NameChips
                label="Waiting for another go"
                items={waiting.failedLast.map((b) => itemChip(b.id, "building", name(b.title), covers[b.id]))}
              />
            }
          >
            {waiting.failedLast.length} builds are waiting for another go after spaghetti.
          </Line>
        )}
        {waiting.low.length === 1 && oneSpool && (
          <Line icon={SpoolIcon}>
            {spoolLink({ className: nameLink, children: oneSpool.name }, oneSpool.id)} is running low
            {left(oneSpool.gramsLeft)}.
          </Line>
        )}
        {waiting.low.length > 1 && (
          <Line
            icon={SpoolIcon}
            chips={
              <NameChips
                label="Spools running low"
                items={waiting.low.map(
                  (spool): NameChip => ({
                    id: spool.id,
                    label: `${spool.name}${left(spool.gramsLeft).replace(", about", ",")}`,
                    link: (props) => spoolLink(props, spool.id),
                    lead: spool.color ? <Swatch color={spool.color} /> : undefined,
                  }),
                )}
              />
            }
          >
            {waiting.low.length} spools are running low.
          </Line>
        )}
        {waiting.upkeep.length > 0 && (
          <Line icon={PrinterIcon}>
            <Link to="/printer" className={nameLink}>
              The printer
            </Link>{" "}
            is due some care: {chores(waiting.upkeep.map((task) => lower(task.name)))}.
          </Line>
        )}
      </ul>
    </Section>
  );
}
