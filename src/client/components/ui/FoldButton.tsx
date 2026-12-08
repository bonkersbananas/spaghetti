import { Button } from "./Button";
import { ExpandIcon } from "./icons";

/**
 * The quiet control under a long group that opens the rest of it in place ("25 more from November"): a quiet small
 * `Button` with a down caret, so it reads as unfolding what is above it and not as a way to a new page. The label says
 * what it adds: how many more, and from where. Opening it takes the button out of the page, so the caller moves focus
 * to the first thing it added. Pulled left by the button's own padding so the words line up with the group's edge.
 */
export function FoldButton({
  count,
  from,
  onOpen,
}: {
  /** How many things opening it adds. */
  count: number;
  /** Where they are from, lower-cased by the caller where it reads as a phrase: "November", "last week". */
  from?: string;
  onOpen: () => void;
}) {
  return (
    <Button variant="quiet" size="sm" className="-ml-3 self-start" aria-expanded={false} onClick={onOpen} data-fold>
      {count} more{from && ` from ${from}`}
      <ExpandIcon size={14} weight="bold" aria-hidden />
    </Button>
  );
}
