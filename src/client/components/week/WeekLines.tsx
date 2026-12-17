import type { Person } from "@shared/api";
import { nameOf } from "@shared/item-name";
import { gramsText } from "@shared/ledger";
import type { Week, WeekCover, WeekStage } from "@shared/week";
import { commentsLine, ideasLine } from "@shared/week-lines";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { BuildsIcon, CommentIcon, IdeasIcon, PrintingIcon, SpoolIcon } from "@/components/ui/icons";
import { ChipThumb, type NameChip, NameChips, nameLink } from "@/components/ui/NameChips";
import { Section } from "@/components/ui/Section";
import { photoSrc } from "@/lib/previews";
import { sessionQuery } from "@/lib/queries";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** One quiet line: a small mark, a short sentence, and the names it counts as chips under it. */
export function Line({
  icon: Icon,
  chips,
  className = "",
  children,
}: {
  icon: typeof BuildsIcon;
  chips?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <li className={`flex items-start gap-3 ${className}`}>
      <Icon size={20} className="text-ink-faint mt-0.5 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-col gap-2.5">
        <p className="text-body text-ink-soft text-pretty">{children}</p>
        {chips}
      </div>
    </li>
  );
}

type Draw = (props: { className: string; children: ReactNode }) => ReactNode;

/** An idea opens as an idea and everything started as a build. */
const drawFor =
  (id: string, stage: WeekStage): Draw =>
  ({ className, children }) =>
    stage === "idea" ? (
      <Link to="/ideas/$ideaId" params={{ ideaId: id }} className={className}>
        {children}
      </Link>
    ) : (
      <Link to="/builds/$buildId" params={{ buildId: id }} className={className}>
        {children}
      </Link>
    );

/** A build, idea or spool as a chip that opens it, with its small picture when it has one. */
export const itemChip = (id: string, stage: WeekStage, label: string, cover?: WeekCover): NameChip => ({
  id,
  label,
  link: drawFor(id, stage),
  lead: cover && <ChipThumb src={photoSrc(cover.id, "thumb")} color={cover.color} />,
});

/** A name that stands alone in its sentence: a calm link. */
export const ItemLink = ({ id, stage, children }: { id: string; stage: WeekStage; children: ReactNode }) =>
  drawFor(id, stage)({ className: nameLink, children });

/** A long note stands in for a title: its first words. Only for an idea with no title. */
const short = (text: string) => {
  const clean = text.trim().replace(/[.!\s]+$/, "");
  if (clean.length <= 28) return clean;
  const cut = clean.slice(0, 28);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 12)).trimEnd()}…`;
};

const name = (title: string | null, fallback = "Untitled") => title?.trim() || fallback;

/** "11 prints: 2 worked, 5 partly, 4 spaghetti." */
function printsText({ prints }: Week) {
  const how = [
    prints.worked && `${prints.worked} worked`,
    prints.partly && `${prints.partly} partly`,
    prints.spaghetti && `${prints.spaghetti} spaghetti`,
    prints.printing && `${prints.printing} still to answer`,
  ].filter(Boolean);
  return `${plural(prints.total, "print")}${how.length > 0 ? `: ${how.join(", ")}` : ""}.`;
}

/**
 * The phone's lead: how the prints went, in one line above the photos (the rest of the lines wait below them, where
 * a long list of names would push the first photo off the screen). Not drawn on desktop, whose column sits beside them.
 */
export function WeekTally({ week }: { week: Week }) {
  if (week.prints.total === 0) return null;
  return (
    <ul data-week-tally className="m-0 flex list-none p-0 lg:hidden">
      <Line icon={PrintingIcon}>{printsText(week)}</Line>
    </ul>
  );
}

interface WeekLinesProps {
  week: Week;
  people: Map<string, Person>;
  /** The tally already leads above the photos: below them, on a phone, its line isn't said twice. */
  tallyAbove?: boolean;
}

/**
 * What happened, in a few quiet lines: how the prints went, which builds were worked on and finished, the ideas
 * and who captured them, what you two said to each other, the filament. A sentence counts and the names it counts
 * are chips under it, or, alone, a link in it; each name is shown once. Computed, never written by Claude.
 */
export function WeekLines({ week, people, tallyAbove }: WeekLinesProps) {
  const { prints, covers } = week;

  // The builds of the week, once each: those finished first, then those only printed, in the order they were printed.
  const builds = new Map<string, string | null>();
  for (const build of week.buildsFinished) builds.set(build.id, build.title);
  const finished = builds.size;
  for (const print of [...week.made, ...week.onTheBed].sort((a, b) => a.at - b.at))
    if (!builds.has(print.itemId)) builds.set(print.itemId, print.title);
  const buildList = [...builds];
  const buildChips = buildList.map(([id, title]) => itemChip(id, "building", name(title), covers[id]));
  const [onlyBuild] = buildList;

  const ideasBy = new Map<string, number>();
  for (const idea of week.ideas) ideasBy.set(idea.by, (ideasBy.get(idea.by) ?? 0) + 1);
  // The signed-in person reads "You": the line is about whoever is reading.
  const { data: session } = useQuery(sessionQuery);
  const me = session?.id;
  const whoIs = (id: string) => ({ id, name: people.get(id)?.name });
  const who = [...ideasBy].map(([id, count]) => ({ who: whoIs(id), count }));
  const ideaChips = week.ideas.map((idea) =>
    itemChip(idea.id, idea.stage, idea.title?.trim() || short(nameOf({ ...idea, stage: "idea" })), covers[idea.id]),
  );
  const [onlyIdea] = week.ideas;

  const talkers = Object.keys(week.comments.byPerson);
  const [onlyThread] = week.comments.threads.length === 1 ? week.comments.threads : [];

  return (
    <Section id="week-lines" title="The week in a few lines" size="overline" className="max-w-content">
      <ul className="m-0 flex list-none flex-col gap-5 p-0">
        {prints.total > 0 && (
          <Line icon={PrintingIcon} className={tallyAbove ? "max-lg:hidden" : ""}>
            {printsText(week)}
          </Line>
        )}
        {builds.size === 1 && onlyBuild && (
          <Line icon={BuildsIcon}>
            {finished ? "Finished" : "Worked on"}{" "}
            <ItemLink id={onlyBuild[0]} stage="building">
              {name(onlyBuild[1])}
            </ItemLink>
            .
          </Line>
        )}
        {builds.size > 1 && (
          <Line icon={BuildsIcon} chips={<NameChips label="Builds of the week" items={buildChips} />}>
            Worked on {builds.size} builds{finished ? ` and finished ${finished}` : ""}.
          </Line>
        )}
        {week.ideas.length === 1 && onlyIdea && (
          <Line icon={IdeasIcon}>
            {ideasLine(who, me).replace(/ 1 idea$/, "")}{" "}
            <ItemLink id={onlyIdea.id} stage={onlyIdea.stage}>
              {ideaChips[0]?.label}
            </ItemLink>
            .
          </Line>
        )}
        {week.ideas.length > 1 && (
          <Line icon={IdeasIcon} chips={<NameChips label="Ideas captured" items={ideaChips} />}>
            {ideasLine(who, me)}.
          </Line>
        )}
        {week.comments.total > 0 && (
          <Line icon={CommentIcon}>
            {commentsLine(week.comments.total, talkers.map(whoIs), me)}
            {onlyThread ? (
              <>
                {" "}
                on{" "}
                <ItemLink id={onlyThread.itemId} stage={onlyThread.stage}>
                  {name(onlyThread.title)}
                </ItemLink>
              </>
            ) : null}
            .
          </Line>
        )}
        {week.grams !== null && (
          <Line icon={SpoolIcon}>About {gramsText(week.grams)} of filament went through the printer.</Line>
        )}
      </ul>
    </Section>
  );
}
