import { SpoolStrand } from "@/components/illustrations/SpoolStrand";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { useIsDesktop } from "@/lib/use-media-query";

/** Builds with none: two ways to start one. */
export function BuildsEmpty({ onNew, onScratch }: { onNew: () => void; onScratch: () => void }) {
  const isDesktop = useIsDesktop();
  return (
    <EmptyState
      illustration={<SpoolStrand />}
      title="Nothing cooking yet"
      action={
        <div className="flex flex-col items-center gap-2">
          <Button variant={isDesktop ? "secondary" : "primary"} onClick={onNew}>
            Pick an idea to print
          </Button>
          <Button variant="quiet" size="sm" onClick={onScratch}>
            From scratch
          </Button>
        </div>
      }
    >
      A build follows one print from the first try to the one that worked: every attempt, setting and photo.
    </EmptyState>
  );
}
