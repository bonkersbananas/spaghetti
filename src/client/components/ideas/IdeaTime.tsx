import { estimateLabel, estimateWords, printEstimate } from "@shared/print-estimate";
import { clockTime } from "@shared/time";
import { ClockIcon } from "@/components/ui/icons";
import { TimeText } from "@/components/ui/TimeText";
import type { ItemView } from "@/lib/items";

/**
 * The idea card's meta line: how long it prints when it knows (the slicer's estimate in its kept files, "~4h", or
 * "~1h+" when its files differ: compact, on one line) with a small clock, else when it was added as it always was. Screen readers
 * hear "Prints in about 4 h".
 */
export function IdeaTime({ item, clock }: { item: ItemView; clock?: boolean }) {
  const estimate = printEstimate(item);
  if (!estimate) return clock ? <>{clockTime(item.createdAt)}</> : <TimeText time={item.createdAt} />;
  return (
    <span className="tabular relative top-px inline-flex items-center gap-1 whitespace-nowrap">
      <ClockIcon size={14} aria-hidden className="shrink-0" />
      <span aria-hidden>{estimateWords(estimate)}</span>
      <span className="sr-only">{estimateLabel(estimate)}</span>
    </span>
  );
}
