import { dueLine } from "@shared/upkeep";
import { Link } from "@tanstack/react-router";
import { ClockIcon } from "@/components/ui/icons";
import { QuietRowContent, quietRowClass } from "@/components/ui/QuietRow";
import { cn } from "@/lib/cn";
import { useDueUpkeep } from "@/lib/upkeep";

/**
 * At most one quiet line when something is due, leading to the Printer page. Nothing when all is well. `oneLine` cuts
 * it at two lines rather than wrapping on (the phone's Now block: the Printer page has the rest).
 */
export default function UpkeepLine({ oneLine = false, lines = 2 }: { oneLine?: boolean; lines?: 1 | 2 }) {
  const due = useDueUpkeep();
  const line = dueLine(
    due.map((task) => ({
      name: task.name,
      status: { fraction: task.fraction, due: task.due, by: task.by },
      sinceHours: task.sinceHours,
      sinceDays: task.sinceDays,
    })),
  );
  if (!line) return null;
  return (
    <Link to="/printer" className={quietRowClass}>
      <QuietRowContent icon={ClockIcon}>
        {/* Up to two lines: the task's sentence gives way to an ellipsis, never "2 m…" of the count after it. */}
        <span className={cn(oneLine && "flex min-w-0 items-end")}>
          <span
            className={cn(
              "text-ink font-semibold",
              oneLine && (lines === 1 ? "truncate" : "line-clamp-2 min-w-0 break-words"),
            )}
          >
            {line.text}
          </span>
          {line.more && (
            <span className={cn("text-ink-faint ml-1.5", oneLine && "shrink-0 whitespace-nowrap")}>· {line.more}</span>
          )}
        </span>
      </QuietRowContent>
    </Link>
  );
}
