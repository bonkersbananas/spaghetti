import type { TagSuggestion } from "@shared/tag-suggest";
import { OfferChip, OfferMore } from "./ForOffer";
import { SparkleIcon } from "./icons";
import { Cross } from "./Tags";

const WHY: Record<TagSuggestion["source"], string> = {
  words: "Its words name it",
  burst: "Like the idea just before",
  claude: "Claude saw it in the photo",
};

/**
 * A suggested tag (decision 0101): the dashed offer of `OfferChip`, "+ 40C3", which one tap takes; the cross after a
 * hairline dismisses it (it is never offered there again). Claude's carries its small sparkle, and every one says in
 * its tooltip where it came from. Never applied by itself.
 */
export function TagOffer({
  suggestion,
  onTake,
  onDismiss,
  className,
}: {
  suggestion: TagSuggestion;
  onTake: () => void;
  onDismiss: () => void;
  className?: string;
}) {
  const why = suggestion.why ? `${WHY[suggestion.source]}: ${suggestion.why}` : WHY[suggestion.source];
  return (
    <OfferChip
      size="sm"
      onClick={onTake}
      aria-label={`Add tag ${suggestion.label}, suggested`}
      title={why}
      className={className}
      more={<OfferMore label={`Not ${suggestion.label}`} icon={<Cross />} onClick={onDismiss} />}
    >
      {/* A clear gap before Claude's sparkle, so it never reads as part of the name. */}
      <span className="inline-flex items-center gap-1.5">
        {suggestion.label}
        {suggestion.source === "claude" && (
          <SparkleIcon size={12} weight="fill" aria-hidden className="text-ink-faint" />
        )}
      </span>
    </OfferChip>
  );
}
