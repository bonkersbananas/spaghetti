import { type PointerEvent, type ReactNode, type RefObject, useEffect, useRef } from "react";
import { collapseChips, MoreChip } from "./Chip";
import { ChipRow } from "./FilterChips";

/* What a line being typed in offers under it: `TagField`'s tags and the "for" line's names (`ForNames`). */

/** "N more" hides at least this many: fewer show in full. */
const MIN_FOLDED = 4;
/** After a press ends, how long the line waits for its click (iOS sends it a few tasks later) before it lets go. */
export const PICK_GRACE = 600;

/**
 * Keeps a line open while one of its chips is pressed: the input may lose the focus (iOS Safari moves it, or drops the
 * keyboard, on the tap), and the line must stay until the chip's click. Spread `pick` on each chip, call `end` first in
 * its click, and have the input's blur do nothing while `picking`.
 */
export function useChipPick(input: RefObject<HTMLInputElement | null>) {
  const picking = useRef(false);
  // A pick holds the line from the chip's pointerdown until its click. On iOS the click, and the mousedown that moves the
  // focus off the input (the chip has a tabindex), come a task or more after the pointerup, so the press cannot end
  // at the pointerup: the hold ends at the click, or `PICK_GRACE` ms after the pointerup for a press that never
  // becomes one (a mouse released off the chip, a touch that turned into a scroll), or at the next pointerdown anywhere.
  const letGo = useRef<() => void>(() => {});
  useEffect(() => () => letGo.current(), []);
  const pick = {
    // The pointerdown also keeps the focus here where the engine honours it; where it doesn't, `picking` holds the line.
    onPointerDown: (event: Pick<PointerEvent, "preventDefault">) => {
      letGo.current();
      picking.current = true;
      event.preventDefault();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const stop = () => {
        clearTimeout(timer);
        document.removeEventListener("pointerup", ended, true);
        document.removeEventListener("pointercancel", ended, true);
        document.removeEventListener("pointerdown", release, true);
        letGo.current = () => {};
      };
      // The hold ends, and the focus returns to the line if the pick did not close it.
      const release = () => {
        stop();
        picking.current = false;
        input.current?.focus({ preventScroll: true });
      };
      const ended = () => {
        document.removeEventListener("pointerup", ended, true);
        document.removeEventListener("pointercancel", ended, true);
        timer = setTimeout(release, PICK_GRACE);
      };
      document.addEventListener("pointerup", ended, true);
      document.addEventListener("pointercancel", ended, true);
      document.addEventListener("pointerdown", release, true);
      letGo.current = stop;
    },
  };
  const end = () => {
    letGo.current();
    picking.current = false;
  };
  return { picking, pick, end };
}

/**
 * With nothing typed, the first `fold` offers (the order given) and the rest behind "N more", alphabetically once
 * shown: no ranking to read into them. A fold is worth its tap only when it hides four or more.
 */
export function foldOffers<T>(
  offers: readonly T[],
  {
    fold,
    label,
    picked = () => false,
    expanded,
  }: { fold: number; label: (offer: T) => string; picked?: (offer: T) => boolean; expanded: boolean },
): { shown: T[]; hidden: number } {
  const ordered = [
    ...offers.slice(0, fold),
    ...offers.slice(fold).sort((a, b) => label(a).localeCompare(label(b), "en")),
  ];
  if (offers.length - fold < MIN_FOLDED) return { shown: ordered, hidden: 0 };
  return collapseChips(ordered, { visible: fold, picked, expanded });
}

/** The chips under the line, wrapped, with "N more" after them while some are folded away. */
export function OfferRow({
  label,
  hidden,
  onMore,
  onPointerDown,
  children,
}: {
  label: string;
  hidden: number;
  onMore: () => void;
  /** The chips' own (`useChipPick`): "N more" is part of picking, not leaving the line. */
  onPointerDown: (event: PointerEvent) => void;
  children: ReactNode;
}) {
  return (
    <ChipRow label={label} wrap className="py-0">
      {children}
      {hidden > 0 && <MoreChip hidden={hidden} onPointerDown={onPointerDown} onClick={onMore} />}
    </ChipRow>
  );
}
