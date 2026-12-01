import { dueLine } from "@shared/upkeep";
import { Link } from "@tanstack/react-router";
import { ClockIcon } from "@/components/ui/icons";
import { QuietRowContent, quietRowClass } from "@/components/ui/QuietRow";
import { cn } from "@/lib/cn";
import { useDueUpkeep } from "@/lib/upkeep";

/**
 * At most one quiet line when something is due, leading to the Printer page. Nothing when all is well. `oneLine` cuts
 * it short rather than wrapping (the phone's Now block: the Printer page has the rest).
 */
export default function UpkeepLine({ oneLine = false }: { oneLine?: boolean }) {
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
        {/* One line: the task's sentence gives way to an ellipsis, never "2 m…" of the count after it. */}
        <span className={cn(oneLine && "flex min-w-0")}>
          <span className={cn("text-ink font-semibold", oneLine && "truncate")}>{line.text}</span>
          {line.more && (
            <span className={cn("text-ink-faint ml-1.5", oneLine && "shrink-0 whitespace-nowrap")}>· {line.more}</span>
          )}
        </span>
      </QuietRowContent>
    </Link>
  );
}
