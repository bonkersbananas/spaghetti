import { SparkleIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";

/** "Reading the label…": a pulse, not a spinner. `small` where it stands in for a tile's meter (`text-caption`). */
export function ReadingLine({ small, className }: { small?: boolean; className?: string }) {
  return (
    <p
      className={cn("text-ink-soft flex items-center", small ? "text-caption gap-1.5" : "text-small gap-2", className)}
      role="status"
    >
      <SparkleIcon size={small ? 14 : 16} weight="fill" aria-hidden className="sg-pulse shrink-0" />
      Reading the label…
    </p>
  );
}
