import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import type { Filters } from "@/lib/filters";

/** The Journal when nothing in it matches the filters. */
export default function FilteredEmpty({ filters, onClear }: { filters: Filters; onClear: () => void }) {
  const failures = filters.outcome === "failures" || filters.outcome === "failed";
  return (
    <EmptyState
      illustration={<EmptyPot />}
      title={failures ? "Not a strand out of place" : "Nothing in this pot"}
      action={
        <Button variant="secondary" onClick={onClear}>
          Clear filters
        </Button>
      }
    >
      {failures
        ? "No failures logged with these filters. When a print goes wrong, log it: it's how the next one goes right."
        : "Nothing in the journal matches these filters yet."}
    </EmptyState>
  );
}
