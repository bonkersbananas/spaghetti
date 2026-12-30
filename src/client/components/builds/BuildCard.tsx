import type { Person } from "@shared/api";
import { tagLabel } from "@shared/attempts";
import { itemName } from "@shared/item-name";
import { isOffTheBed, offTheBedLabel } from "@shared/print-progress";
import { inlineTime, relativeTime } from "@shared/time";
import { m } from "motion/react";
import type { Ref } from "react";
import { Card, coverPhoto } from "@/components/ui/Card";
import { Chip } from "@/components/ui/Chip";
import { CutName } from "@/components/ui/CutName";
import { BuildsIcon } from "@/components/ui/icons";
import { MetaList } from "@/components/ui/MetaList";
import { PhotoRow } from "@/components/ui/PhotoRow";
import { PrintTile } from "@/components/ui/PrintTile";
import { ReactionGlance } from "@/components/ui/ReactionGlance";
import { useReflow } from "@/components/ui/Reflow";
import { TimeText } from "@/components/ui/TimeText";
import { cn } from "@/lib/cn";
import { useForLine } from "@/lib/for-whom";
import type { ItemView } from "@/lib/items";
import { coverOf, photoAlt, plateAlt } from "@/lib/previews";
import { usePrintProgress } from "@/lib/print-progress";
import { useTagOptions } from "@/lib/tag-options";
import { useUnreadCount, useUnreadThreadSearch } from "@/lib/unread-comments";
import { useTimeText } from "@/lib/use-now";
import { OutcomeChip } from "./Outcome";

/**
 * "Attempt 3 · 2 h ago", "Attempt 3 · about 45 min left" while it prints,
 * "Started yesterday". The time never breaks across lines.
 */
function ActivityLine({ item }: { item: ItemView }) {
  const last = item.attempts.at(-1);
  const progress = usePrintProgress(
    last && last.outcome === null && last.endedAt === null ? last.id : undefined,
    last?.printedAt ?? 0,
    last?.settings.estimatedMinutes,
  );
  const printed = useTimeText((now) => (last ? relativeTime(last.finishedAt ?? last.printedAt, now) : ""));
  if (!last) {
    return (
      <>
        Started{" "}
        <span className="whitespace-nowrap">
          <TimeText time={item.startedAt ?? item.createdAt} as={inlineTime} />
        </span>
      </>
    );
  }
  // A print on the bed says how long is left (or that it should be done), not when it started.
  const offBed = isOffTheBed(last) && last.endedAt !== null;
  const when = offBed
    ? lowerFirst(`${offTheBedLabel(last.endedAt as number)} · how did it go?`)
    : last.outcome === null
      ? lowerFirst(progress.label)
      : printed;
  // A half-width card on a phone has room for two short lines: the one thing that is news (time left, the
  // question, when), in sentence case, without the attempt's number (the badge says how it went, and "Off the
  // bed") or the layer count.
  const short = offBed
    ? "How did it go?"
    : last.outcome === null
      ? upperFirst(progress.label.split(" · ").at(-1) ?? "")
      : upperFirst(when);
  return (
    <>
      <span className="md:hidden">{short}</span>
      <MetaList className="hidden md:block">
        <span className="whitespace-nowrap">Attempt {last.number}</span>
        {/* "done around 10:38 AM" may wrap in a narrow card; a relative time never does. */}
        <span className={cn(last.outcome !== null && !offBed && "whitespace-nowrap")}>{when}</span>
      </MetaList>
    </>
  );
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/**
 * A build in progress: its cover first (the one its page leads with), how the
 * last attempt went over it, why when it didn't work (its first failure tag), and when.
 */
export function BuildCard({
  item,
  person,
  via,
  landing,
  ref,
}: {
  item: ItemView;
  person?: Person;
  via?: string;
  landing?: boolean;
  ref?: Ref<HTMLLIElement>;
}) {
  // The build's cover, as on its page: the best photo, else its newest plate render, else its note card.
  const cover = coverOf(item);
  const last = item.attempts.at(-1);
  const unread = useUnreadCount(item.id);
  const forLine = useForLine();
  const toThread = useUnreadThreadSearch(item.id);
  const failureOptions = useTagOptions("failure");
  // What went wrong last time, under the title: the outcome chip over the photo says how it went, this says why.
  const tag = last?.outcome && last.outcome !== "success" ? last.failureTags[0] : undefined;
  return (
    <m.li {...useReflow(landing)} ref={ref} className="list-none">
      <Card
        link={{ to: "/builds/$buildId", params: { buildId: item.id }, search: toThread as never }}
        aspect="portrait"
        photo={coverPhoto(cover, cover.kind === "plate" ? plateAlt(item) : photoAlt(item))}
        // A build with neither a photo nor a note shows its name on the index card, once.
        title={cover.kind === "note" && cover.fromTitle ? undefined : item.title}
        note={cover.kind === "note" ? cover.text : item.note || undefined}
        unread={unread}
        // The chip over the photo carries the outcome's colour; the reason under the title stays quiet ink.
        sub={tag && tagLabel("failure", tag, failureOptions)}
        chips={
          last ? (
            <OutcomeChip outcome={last.outcome} offTheBed={isOffTheBed(last)} onPhoto className="shadow-soft" />
          ) : (
            <Chip className="bg-veil text-on-veil backdrop-blur-md">Not printed yet</Chip>
          )
        }
        meta={
          <>
            {forLine(item.forWhom) && <span className="hidden md:block">{forLine(item.forWhom)}</span>}
            <ActivityLine item={item} />
          </>
        }
        reactions={<ReactionGlance reactions={item.reactions} />}
        // A build the printer made is the printer's, not whoever paired the bridge (decision 0076).
        person={item.fromPrinter ? undefined : person}
        via={via}
        printer={item.fromPrinter}
        className="h-full"
      />
    </m.li>
  );
}

/**
 * A done or shelved build, quieter than the work in progress: a small
 * picture (its cover; the build glyph where only a note would be), the title and how it ended.
 */
export function BuildRow({ item }: { item: ItemView }) {
  const cover = coverOf(item);
  const ended = item.finishedAt ?? item.updatedAt;
  const attempts = item.attempts.length;
  const title = itemName(item).text;
  return (
    <li className="list-none">
      <PhotoRow
        link={{ to: "/builds/$buildId", params: { buildId: item.id } }}
        photo={coverPhoto(cover, "") ?? null}
        tile={<BuildsIcon size={24} aria-hidden />}
        faded={item.stage === "shelved"}
      >
        <span className="min-w-0 flex-1">
          <CutName className={cn("text-body font-semibold", item.stage === "shelved" ? "text-ink-soft" : "text-ink")}>
            {title}
          </CutName>
          <span className="text-small text-ink-faint block truncate">
            {item.stage === "done" ? "Done" : "Shelved"} <TimeText time={ended} as={inlineTime} />
            {attempts > 0 && ` · ${attempts} ${attempts === 1 ? "attempt" : "attempts"}`}
          </span>
        </span>
      </PhotoRow>
    </li>
  );
}

/**
 * A finished build as a picture with its name and when it was done under it (Done on Builds): its cover, as the page
 * leads with it. `lead` for the newest few, drawn large (with the photo's large size, not the thumbnail).
 */
export function BuildTile({ item, lead }: { item: ItemView; lead?: 0 | 1 | 2 }) {
  const cover = coverOf(item);
  const title = itemName(item).text;
  const alt = cover.kind === "plate" ? plateAlt(item) : photoAlt(item);
  const photo = coverPhoto(cover, alt, lead === undefined ? "thumb" : "large");
  return (
    <PrintTile
      link={{ to: "/builds/$buildId", params: { buildId: item.id } }}
      photo={photo}
      note={cover.kind === "note" ? cover.text : title}
      // A note card that is the title standing in already says it: the caption is only the date.
      title={cover.kind === "note" && cover.fromTitle ? undefined : title}
      meta={<TimeText time={item.finishedAt ?? item.updatedAt} as={inlineTime} />}
      lead={lead}
    />
  );
}
