import { Button } from "@/components/ui/Button";
import { type SaveState, SaveStatus } from "@/components/ui/SaveStatus";
import { cn } from "@/lib/cn";
import { isMac } from "@/lib/hotkeys";
import { useIsDesktop } from "@/lib/use-media-query";

/**
 * The foot of an answer sheet: the save state, how many prints wait (in a run) and the one button, which says what it
 * does: "Skip for now" leaves what is shown waiting and goes on, "Next" goes on, "Done" ends.
 */
export function RunFooter({
  more,
  answered,
  quiet,
  label,
  status,
  statusLabels,
  onDone,
}: {
  /** Prints still to come after what is shown. */
  more: number;
  answered: boolean;
  /** Nothing is answered yet: the button steps back. */
  quiet: boolean;
  /** Words of its own, for what the button does here ("Finish attempt"). */
  label?: string;
  status: SaveState;
  statusLabels?: Partial<Record<Exclude<SaveState, "idle">, string>>;
  onDone: () => void;
}) {
  const isDesktop = useIsDesktop();
  const goesOn = more > 0;
  return (
    // On a phone the save status is a line of its own above the button, in the footer's normal flow, so it never covers
    // what the sheet shows; on desktop it sits beside the button.
    <div className="flex min-w-0 flex-1 flex-col gap-1.5 md:flex-row md:items-center md:justify-end md:gap-3">
      <SaveStatus
        state={status}
        labels={statusLabels}
        className={cn("max-md:justify-center max-md:self-stretch", !goesOn && "md:ml-auto")}
      />
      {/* On a phone the run's count (quiet) and the button share one row, as the build page's action bar does, so the
          footer is as tall as ever; on desktop they are items of the footer's own row. */}
      <div className="max-md:flex max-md:items-center max-md:gap-3 md:contents">
        {goesOn && (
          <p className="text-small text-ink-soft tabular shrink-0 md:mr-auto" aria-live="polite">
            {more} more waiting
          </p>
        )}
        <Button
          variant={quiet ? "secondary" : "primary"}
          size={isDesktop ? "md" : "lg"}
          className="max-md:min-w-0 max-md:flex-1"
          onClick={onDone}
          shortcut={[isMac ? "⌘" : "Ctrl", "Enter"]}
        >
          {label ?? (goesOn ? (answered ? "Next" : "Skip for now") : "Done")}
        </Button>
      </div>
    </div>
  );
}
