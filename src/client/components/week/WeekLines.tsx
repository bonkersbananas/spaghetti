import type { Person } from "@shared/api";
import { nameOf } from "@shared/item-name";
import { gramsText } from "@shared/ledger";
import type { Week, WeekStage } from "@shared/week";
import { commentsLine, ideasLine } from "@shared/week-lines";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { BuildsIcon, CommentIcon, IdeasIcon, PrintingIcon, SpoolIcon } from "@/components/ui/icons";
import { type NameChip, NameChips } from "@/components/ui/NameChips";
import { Section } from "@/components/ui/Section";
import { sessionQuery } from "@/lib/queries";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** One quiet line: a small mark, a short sentence, and the names it counts as chips under it. */
export function Line({
  icon: Icon,
  chips,
  single,
  children,
}: {
  icon: typeof BuildsIcon;
  chips?: ReactNode;
  /** Only one name: it sits after the sentence, not on a row of its own. */
  single?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3">
      <Icon size={20} className="text-ink-faint mt-0.5 shrink-0" aria-hidden />
      <div className={single ? "flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2" : "flex min-w-0 flex-col gap-2.5"}>
        <p className="text-body text-ink-soft text-pretty">{children}</p>
        {chips}
      </div>
    </li>
  );
}

/** A build, idea or spool as a chip that opens it. An idea opens as an idea and everything started as a build. */
export const buildChip = (id: string, title: string | null, fallback = "Untitled"): NameChip => ({
  id,
  label: title?.trim() || fallback,
  link: ({ className, children }) => (
    <Link to="/builds/$buildId" params={{ buildId: id }} className={className}>
      {children}
    </Link>
  ),
});
export const itemChip = (id: string, stage: WeekStage, label: string): NameChip =>
  stage === "idea"
    ? {
        id,
        label,
        link: ({ className, children }) => (
          <Link to="/ideas/$ideaId" params={{ ideaId: id }} className={className}>
            {children}
          </Link>
        ),
      }
    : { ...buildChip(id, label), label };

/** A long note stands in for a title: its first words. */
const short = (text: string) => {
  const clean = text.trim().replace(/[.!\s]+$/, "");
  if (clean.length <= 28) return clean;
  const cut = clean.slice(0, 28);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 12)).trimEnd()}…`;
};

const name = (title: string | null, fallback = "Untitled") => title?.trim() || fallback;

interface WeekLinesProps {
  week: Week;
  people: Map<string, Person>;
}

/**
 * What happened, in a few quiet lines: how the prints went, which builds were worked on and finished, the ideas
 * and who captured them, what you two said to each other, the filament. Every name is a link. Computed, never
 * written by Claude.
 */
export function WeekLines({ week, people }: WeekLinesProps) {
  const { prints } = week;
  const how = [
    prints.worked && `${prints.worked} worked`,
    prints.partly && `${prints.partly} partly`,
    prints.spaghetti && `${prints.spaghetti} spaghetti`,
    prints.printing && `${prints.printing} still to answer`,
  ].filter(Boolean);

  // The builds the prints belonged to, once each, in the order they were printed.
  const builds = new Map<string, string | null>();
  for (const print of [...week.made, ...week.onTheBed].sort((a, b) => a.at - b.at))
    builds.set(print.itemId, print.title);

  const ideasBy = new Map<string, number>();
  for (const idea of week.ideas) ideasBy.set(idea.by, (ideasBy.get(idea.by) ?? 0) + 1);
  // The signed-in person reads "You": the line is about whoever is reading.
  const { data: session } = useQuery(sessionQuery);
  const me = session?.id;
  const whoIs = (id: string) => ({ id, name: people.get(id)?.name });
  const who = [...ideasBy].map(([id, count]) => ({ who: whoIs(id), count }));

  const talkers = Object.keys(week.comments.byPerson);

  return (
    <Section id="week-lines" title="The week in a few lines" size="overline" className="max-w-content">
      <ul className="m-0 flex list-none flex-col gap-5 p-0">
        {prints.total > 0 && (
          <Line icon={PrintingIcon}>
            {plural(prints.total, "print")}
            {how.length > 0 && `: ${how.join(", ")}`}.
          </Line>
        )}
        {builds.size > 0 && (
          <Line
            icon={BuildsIcon}
            single={builds.size === 1}
            chips={
              <NameChips label="Builds worked on" items={[...builds].map(([id, title]) => buildChip(id, title))} />
            }
          >
            {builds.size === 1 ? "Worked on" : `Worked on ${builds.size} builds.`}
          </Line>
        )}
        {week.buildsFinished.length > 0 && (
          <Line
            icon={BuildsIcon}
            single={week.buildsFinished.length === 1}
            chips={
              <NameChips label="Builds finished" items={week.buildsFinished.map((b) => buildChip(b.id, b.title))} />
            }
          >
            {week.buildsFinished.length === 1 ? "Finished" : `Finished ${week.buildsFinished.length} builds.`}
          </Line>
        )}
        {week.ideas.length > 0 && (
          <Line
            icon={IdeasIcon}
            single={week.ideas.length === 1}
            chips={
              <NameChips
                label="Ideas captured"
                items={week.ideas.map((idea) =>
                  itemChip(idea.id, idea.stage, short(nameOf({ ...idea, stage: "idea" }))),
                )}
              />
            }
          >
            {ideasLine(who, me)}.
          </Line>
        )}
        {week.comments.total > 0 && (
          <Line
            icon={CommentIcon}
            single={week.comments.threads.length === 1}
            chips={
              week.comments.threads.length > 0 && (
                <NameChips
                  label="Where the comments are"
                  items={week.comments.threads.map((t) => itemChip(t.itemId, t.stage, name(t.title)))}
                />
              )
            }
          >
            {commentsLine(week.comments.total, talkers.map(whoIs), me)}
            {week.comments.threads.length > 0 ? " on" : "."}
          </Line>
        )}
        {week.grams !== null && (
          <Line icon={SpoolIcon}>About {gramsText(week.grams)} of filament went through the printer.</Line>
        )}
      </ul>
    </Section>
  );
}
