import { Link } from "@tanstack/react-router";
import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { SpoolStrand } from "@/components/illustrations/SpoolStrand";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { PlusIcon } from "@/components/ui/icons";

/** Today in a new notebook: no idea and no build. */
export function NothingYet({ onNew }: { onNew: () => void }) {
  return (
    <EmptyState
      illustration={<EmptyPot />}
      title="Nothing on the stove yet"
      action={
        <Button variant="secondary" icon={PlusIcon} onClick={onNew}>
          New idea
        </Button>
      }
    >
      Capture an idea or start a build. What's printing and what to pick up next will show here.
    </EmptyState>
  );
}

/** Today with nothing printing and nothing waiting. */
export function AllQuiet() {
  return (
    <EmptyState
      illustration={<SpoolStrand />}
      title="All quiet in the kitchen"
      action={
        <Link to="/ideas" className="focus-ring rounded-md">
          <Button variant="secondary" tabIndex={-1}>
            See the ideas
          </Button>
        </Link>
      }
    >
      Nothing is printing and nothing is waiting. Pick an idea and put it on the bed.
    </EmptyState>
  );
}
