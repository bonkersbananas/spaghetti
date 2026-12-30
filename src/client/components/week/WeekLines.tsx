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
  sentenceClassName = "",
  children,
}: {
  icon: typeof BuildsIcon;
  chips?: ReactNode;
  className?: string;
  /** For the sentence alone, where its chips stay. */
  sentenceClassName?: string;
  children: ReactNode;
}) {
  return (
    <li className={`flex items-start gap-3 ${className}`}>
      <Icon size={20} className="text-ink-faint mt-0.5 shrink-0" aria-hidden />
      <div className="flex min-w-0 flex-col gap-2.5">
        <p className={`text-body text-ink-soft text-pretty ${sentenceClassName}`}>{children}</p>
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

/** How the one print of a week went, in the app's own words. */
const onePrintWent = ({ prints }: Week) =>
  prints.worked
    ? "it worked"
    : prints.partly
      ? "it came out partly"
      : prints.spaghetti
        ? "it went to spaghetti"
        : "it is still to answer";

/**
 * "11 prints: 2 worked, 5 partly, 4 spaghetti." A week with one print says it in one sentence, with the build when
 * that is the only one worked on and nothing was finished: "1 print of Cable clips, and it went to spaghetti."
 */
function PrintsSentence({ week, parts }: { week: Week; parts: ReturnType<typeof useParts> }) {
  const { prints } = week;
  if (prints.total === 1) {
    const { onlyBuild } = parts;
    if (mergesBuild(week, parts) && onlyBuild)
      return (
        <>
          1 print of{" "}
          <ItemLink id={onlyBuild[0]} stage="building">
            {name(onlyBuild[1])}
          </ItemLink>
          , and {onePrintWent(week)}.
        </>
      );
    return <>1 print, and {onePrintWent(week)}.</>;
  }
  const how = [
    prints.worked && `${prints.worked}\u00A0worked`,
    prints.partly && `${prints.partly}\u00A0partly`,
    prints.spaghetti && `${prints.spaghetti}\u00A0spaghetti`,
    prints.printing && `${prints.printing}\u00A0still to answer`,
  ].filter(Boolean);
  return (
    <>
      {plural(prints.total, "print")}
      {how.length > 0 ? `: ${how.join(", ")}` : ""}.
    </>
  );
}

/** One print and the one build it was of, nothing finished: the print's sentence names the build and "Worked on" stays out. */
const mergesBuild = (week: Week, { builds, finished }: ReturnType<typeof useParts>) =>
  week.prints.total === 1 && builds.size === 1 && finished === 0;

/** The week's counted things, shared by the lead above the photos and the lines below them. */
function useParts(week: Week, people: Map<string, Person>) {
  const { covers } = week;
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
  return { builds, finished, buildChips, onlyBuild, who, me, whoIs, ideaChips, onlyIdea };
}

/** "Worked on 8 builds and finished 2." or, for one build, a link in its sentence. */
function BuildsSentence({ parts }: { parts: ReturnType<typeof useParts> }) {
  const { builds, finished, onlyBuild } = parts;
  if (builds.size === 1 && onlyBuild)
    return (
      <>
        {finished ? "Finished" : "Worked on"}{" "}
        <ItemLink id={onlyBuild[0]} stage="building">
          {name(onlyBuild[1])}
        </ItemLink>
        .
      </>
    );
  return (
    <>
      Worked on {builds.size} builds{finished ? ` and finished ${finished}` : ""}.
    </>
  );
}

/** "Sam captured 10 ideas and you 7." or, for one idea, a link in its sentence. */
function IdeasSentence({ week, parts }: { week: Week; parts: ReturnType<typeof useParts> }) {
  const { who, me, onlyIdea, ideaChips } = parts;
  if (week.ideas.length === 1 && onlyIdea)
    return (
      <>
        {ideasLine(who, me).replace(/ 1 idea$/, "")}{" "}
        <ItemLink id={onlyIdea.id} stage={onlyIdea.stage}>
          {ideaChips[0]?.label}
        </ItemLink>
        .
      </>
    );
  return <>{ideasLine(who, me)}.</>;
}

/**
 * The phone's lead above the photos: the week's counting sentences without their chips (prints, builds, ideas), set
 * like Today's summary and Claude's paragraph. The chips, comments and filament wait below the photos, where a long
 * list of names would push the first photo off the screen. Not drawn on desktop, whose column sits beside them.
 */
export function WeekLead({ week, people }: WeekLinesProps) {
  const parts = useParts(week, people);
  const hasBuilds = parts.builds.size > 0;
  const hasIdeas = week.ideas.length > 0;
  if (week.prints.total === 0 && !hasBuilds && !hasIdeas) return null;
  return (
    <p data-week-lead className="font-display text-title text-ink max-w-content text-pretty lg:hidden">
      {week.prints.total > 0 && (
        <>
          <PrintsSentence week={week} parts={parts} />{" "}
        </>
      )}
      {hasBuilds && !mergesBuild(week, parts) && (
        <>
          <BuildsSentence parts={parts} />{" "}
        </>
      )}
      {hasIdeas && <IdeasSentence week={week} parts={parts} />}
    </p>
  );
}

interface WeekLinesProps {
  week: Week;
  people: Map<string, Person>;
  /** The lead already says the prints, builds and ideas above the photos: below them, on a phone, they aren't said twice. */
  leadAbove?: boolean;
}

/**
 * What happened, in a few quiet lines: how the prints went, which builds were worked on and finished, the ideas
 * and who captured them, what you two said to each other, the filament. A sentence counts and the names it counts
 * are chips under it, or, alone, a link in it; each name is shown once. Computed, never written by Claude.
 */
export function WeekLines({ week, people, leadAbove }: WeekLinesProps) {
  const { prints } = week;
  const parts = useParts(week, people);
  const { builds, buildChips, ideaChips, whoIs } = parts;
  // Said by the lead on a phone: a line with chips keeps its chips, one without goes.
  const said = leadAbove ? "max-lg:hidden" : "";

  const talkers = Object.keys(week.comments.byPerson);
  const [onlyThread] = week.comments.threads.length === 1 ? week.comments.threads : [];
  const { me } = parts;
  // Below the photos on a phone only chips, comments and filament are left: with none of them, no heading over nothing.
  const nothingLeft =
    !!leadAbove && builds.size <= 1 && week.ideas.length <= 1 && week.comments.total === 0 && week.grams === null;

  return (
    <Section
      id="week-lines"
      title="The week in a few lines"
      size="overline"
      className={`max-w-content ${nothingLeft ? "max-lg:hidden" : ""}`}
    >
      <ul className="m-0 flex list-none flex-col gap-5 p-0">
        {prints.total > 0 && (
          <Line icon={PrintingIcon} className={said}>
            <PrintsSentence week={week} parts={parts} />
          </Line>
        )}
        {builds.size === 1 && !mergesBuild(week, parts) && (
          <Line icon={BuildsIcon} className={said}>
            <BuildsSentence parts={parts} />
          </Line>
        )}
        {builds.size > 1 && (
          <Line
            icon={BuildsIcon}
            sentenceClassName={said}
            chips={<NameChips label="Builds of the week" items={buildChips} />}
          >
            <BuildsSentence parts={parts} />
          </Line>
        )}
        {week.ideas.length === 1 && (
          <Line icon={IdeasIcon} className={said}>
            <IdeasSentence week={week} parts={parts} />
          </Line>
        )}
        {week.ideas.length > 1 && (
          <Line
            icon={IdeasIcon}
            sentenceClassName={said}
            chips={<NameChips label="Ideas captured" items={ideaChips} />}
          >
            <IdeasSentence week={week} parts={parts} />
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
