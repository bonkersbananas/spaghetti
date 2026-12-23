import type { ShortcutId } from "@shared/shortcuts";
import { Button } from "@/components/ui/Button";
import { NextIcon, PreviousIcon } from "@/components/ui/icons";
import { cn } from "@/lib/cn";
import { shortcutCaps } from "@/lib/hotkeys";

interface StepNavProps {
  /** What is stepped through: "Weeks", "Years". */
  label: string;
  /** Left out where there is nothing that way: the button isn't drawn, the other keeps its side. */
  previous?: () => void;
  next?: () => void;
  previousShortcut: ShortcutId;
  nextShortcut: ShortcutId;
  className?: string;
}

/**
 * Previous and next of a page that comes in a row (a week, a year), a thumb's reach apart on a phone and a key press
 * on a keyboard (← and →, bound by the page).
 */
export function StepNav({ label, previous, next, previousShortcut, nextShortcut, className }: StepNavProps) {
  return (
    <nav aria-label={label} className={cn("flex items-center justify-between gap-3", className)}>
      {previous ? (
        <Button variant="secondary" icon={PreviousIcon} shortcut={shortcutCaps(previousShortcut)} onClick={previous}>
          Previous
        </Button>
      ) : (
        <span />
      )}
      {next ? (
        <Button variant="secondary" shortcut={shortcutCaps(nextShortcut)} onClick={next}>
          Next
          <NextIcon size={20} weight="bold" aria-hidden />
        </Button>
      ) : (
        <span />
      )}
    </nav>
  );
}
