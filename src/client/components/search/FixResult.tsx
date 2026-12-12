import type { FixHit } from "@shared/api";
import { tagLabel } from "@shared/attempts";
import { excerpt, highlight, type SearchTerm } from "@shared/search";
import { relativeTime } from "@shared/time";
import { forwardRef } from "react";
import { OutcomeChip } from "@/components/builds/Outcome";
import { ActionCard } from "@/components/ui/ActionCard";
import { ChangeLine } from "@/components/ui/ChangeLine";
import { Highlight } from "@/components/ui/Highlight";
import { BuildsIcon } from "@/components/ui/icons";
import { useTagOptions } from "@/lib/tag-options";
import { afterWords, attemptLink, NOTE_MAX, ResultRow, usePlateFallback } from "./Results";
import { StartAgain } from "./StartAgain";

interface FixResultProps {
  fix: FixHit;
  terms: readonly SearchTerm[];
  selected: boolean;
  onHover: () => void;
  onOpen: () => void;
}

/**
 * What fixed a problem the search named: the attempt that went better, the failure it came after, what changed since
 * on the semolina marks the build's story uses, its note, and "Start again with these" in the same card.
 */
export const FixResult = forwardRef<HTMLAnchorElement, FixResultProps>(function FixResult(
  { fix, terms, selected, onHover, onOpen },
  ref,
) {
  const failureOptions = useTagOptions("failure");
  const { attempt, item, after } = fix;
  const plate = usePlateFallback(fix.photo, item.id);
  const title = item.title?.trim() || "Untitled build";
  // The change the words matched leads, so the card says why it was found.
  const hits = (part: string) => highlight(part, terms).some((piece) => piece.match);
  const changes = [...fix.changes.filter(hits), ...fix.changes.filter((change) => !hits(change))];
  const tags = after.tags.map((slug) => tagLabel("failure", slug, failureOptions));
  return (
    <ActionCard
      selected={selected}
      action={
        <StartAgain hit={fix} onStart={onOpen}>
          Start again with these
        </StartAgain>
      }
    >
      <ResultRow
        ref={ref}
        link={attemptLink(fix)}
        photo={fix.photo}
        plate={plate}
        attempt={fix}
        name={title}
        fallbackIcon={BuildsIcon}
        selected={selected}
        onPointerEnter={onHover}
        onOpen={onOpen}
        inCard="lg"
      >
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <OutcomeChip outcome={attempt.outcome} />
          <span className="text-small text-ink-faint ml-auto shrink-0 whitespace-nowrap">
            <span className="md:hidden">attempt {fix.number} · </span>
            {relativeTime(attempt.printedAt)}
          </span>
        </span>
        <span className="text-body text-ink line-clamp-2 min-w-0 font-semibold">
          <Highlight text={title} terms={terms} />
          <span className="text-small text-ink-faint hidden font-medium md:inline">
            {" "}
            <span className="whitespace-nowrap">· attempt {fix.number}</span>
          </span>
          {fix.partsLabel && (
            <span className="text-small text-ink-faint font-medium">
              {" "}
              <span className="whitespace-nowrap">
                <span className="hidden md:inline">· </span>
                {fix.partsLabel}
              </span>
            </span>
          )}
        </span>
        <span className="text-small text-ink-faint">{afterWords(after, tags)}</span>
        {fix.changes.length > 0 ? (
          <ChangeLine
            changes={changes.map((text) => ({ key: text, text }))}
            label={`Changed since attempt ${after.number}: `}
          />
        ) : (
          <span className="text-small text-ink-faint">Same settings as attempt {after.number}</span>
        )}
        {attempt.note && (
          <Highlight
            text={excerpt(attempt.note, terms, NOTE_MAX)}
            terms={terms}
            className="text-body text-ink-soft line-clamp-2"
          />
        )}
      </ResultRow>
    </ActionCard>
  );
});
