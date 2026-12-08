import { dueLine } from "@shared/upkeep";
import { Link } from "@tanstack/react-router";
import { ClockIcon } from "@/components/ui/icons";
import { QuietRowContent, quietRowClass } from "@/components/ui/QuietRow";
import { cn } from "@/lib/cn";
import { useDueUpkeep } from "@/lib/upkeep";

/**
 * At most one quiet line when something is due, leading to the Printer page. Nothing when all is well. `oneLine` keeps
 * it to one line, cutting the name rather than wrapping on (the phone's Now block: the Printer page has the rest).
 */
export default function UpkeepLine({ oneLine = false }: { oneLine?: boolean }) {
  const due = useDueUpkeep();
  const line = dueLine(due);
  if (!line) return null;
  return (
    <Link to="/printer" className={quietRowClass}>
      <QuietRowContent icon={ClockIcon}>
        {/* One line on a phone: the task's name gives way to an ellipsis, never the words after it or the count. */}
        <span className={cn(oneLine ? "flex min-w-0 items-baseline" : "block")}>
          <span className={cn("text-ink font-semibold", oneLine && "min-w-0 truncate")}>{line.name}</span>
          <span className={cn("text-ink font-semibold", oneLine && "shrink-0 whitespace-pre")}>: {line.words}</span>
          {line.more && (
            <span className={cn("text-ink-faint ml-1.5", oneLine && "shrink-0 whitespace-nowrap")}>· {line.more}</span>
          )}
        </span>
      </QuietRowContent>
    </Link>
  );
}
