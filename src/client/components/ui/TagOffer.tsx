import type { TagSuggestion } from "@shared/tag-suggest";
import { cn } from "@/lib/cn";
import { OfferChip } from "./ForOffer";
import { CloseIcon, SparkleIcon } from "./icons";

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
      onClick={onTake}
      aria-label={`Add tag ${suggestion.label}, suggested`}
      title={why}
      className={cn("max-md:h-7", className)}
      more={
        <button
          type="button"
          aria-label={`Not ${suggestion.label}`}
          title="Don't suggest it here"
          onClick={onDismiss}
          className="pressable focus-ring touch-target before:bg-ink/20 hover:text-ink rounded-pill relative inline-flex items-center pr-2.5 pl-2 before:absolute before:inset-y-2 before:left-0 before:w-px"
        >
          <CloseIcon size={12} weight="bold" aria-hidden />
        </button>
      }
    >
      <span className="inline-flex items-center gap-1">
        {suggestion.label}
        {suggestion.source === "claude" && (
          <SparkleIcon size={12} weight="fill" aria-hidden className="text-ink-faint" />
        )}
      </span>
    </OfferChip>
  );
}
