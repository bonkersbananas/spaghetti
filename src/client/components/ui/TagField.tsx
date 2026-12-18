import { tagOffers } from "@shared/idea-tag-edits";
import { cleanTag, MAX_TAG_LENGTH, type TagUse, tagKey } from "@shared/idea-tags";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { collapseChips, MoreChip, ToggleChip } from "./Chip";
import { ChipRow } from "./FilterChips";
import { Hash } from "./Hash";

/**
 * What is typed, cut where the tag it makes (as `cleanTag` keeps it: no "#", commas or doubled spaces) is full: the
 * field stops at what the save keeps, however it was typed or pasted.
 */
function withinLimit(value: string): string {
  const kept = cleanTag(value);
  // Full when one more letter would add nothing (also when the 32nd place is a space that the save trims).
  if (cleanTag(`${value}x`) !== kept) return value;
  let cut = value;
  while (cut && cleanTag(cut.slice(0, -1)) === kept) cut = cut.slice(0, -1);
  return cut;
}

interface TagFieldProps {
  /** The tags in use, most used first: offered as you type, one tap to add. */
  uses: readonly TagUse[];
  /** The idea's own tags, which aren't offered again. */
  own: readonly string[];
  /** Adds one: as the tag in use is spelled when one matches what is typed, else as typed. */
  onAdd: (tag: string) => void;
  /** It is done: Escape, or the focus left it. */
  onClose: () => void;
  /**
   * With nothing typed, offer only the first this many of `uses` and "N more" after them, which shows the rest in place,
   * alphabetically, with no counts (capture, whose `uses` are the most recently used first: every tag in use filled half
   * a phone's sheet); "N more" only when it hides four or more. Unset, the eight most used, with counts.
   */
  fold?: number;
  className?: string;
}

/** "N more" hides at least this many: fewer show in full. */
const MIN_FOLDED = 4;

/**
 * Adding a tag (decision 0100): a quiet line that reads like the "for" line ("tag ___"), with the tags in use under it
 * as chips, those that match what is typed first. A chip adds its tag in one tap and the line closes; Enter adds what is
 * typed and leaves the line open for another; Escape closes it, and leaving it adds what is typed and closes it. Loaded when it opens.
 */
export default function TagField({ uses, own, onAdd, onClose, fold, className }: TagFieldProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  // A chip is being pressed: the input may lose the focus (iOS Safari moves it, or drops the keyboard, on the tap) but the
  // line stays until the chip's click. Cleared when the finger lifts or is cancelled.
  const picking = useRef(false);
  const [typed, setTyped] = useState("");
  const limitId = useId();
  // The limit is said before it bites: the field stops at it, so the last few characters show how many are left.
  const length = [...cleanTag(typed)].length;
  const nearLimit = length >= MAX_TAG_LENGTH - 6;
  const [unfolded, setUnfolded] = useState(false);
  const folds = fold !== undefined && !tagKey(typed);
  const matches = tagOffers(uses, typed, own, folds ? Number.POSITIVE_INFINITY : undefined);
  // A fold is worth its tap only when it hides four or more: up to `fold + 3` show in full. Past the first few, which are
  // in the order given (the most recent), the rest are alphabetical: no ranking to read into them.
  const worthFolding = folds && matches.length - fold >= MIN_FOLDED;
  const ordered = folds
    ? [...matches.slice(0, fold), ...matches.slice(fold).sort((a, b) => a.label.localeCompare(b.label, "en"))]
    : matches;
  const { shown: offers, hidden } = worthFolding
    ? collapseChips(ordered, { visible: fold, picked: () => false, expanded: unfolded })
    : { shown: ordered, hidden: 0 };
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
  const pick = {
    // The pointerdown also keeps the focus here where the engine honours it; where it doesn't, `picking` holds the line.
    onPointerDown: (event: { preventDefault: () => void }) => {
      picking.current = true;
      event.preventDefault();
      // Wherever the press ends (a mouse released off the chip, a cancelled touch), not only on the chip. The click
      // follows a pointerup on the chip at once; a press that ends elsewhere leaves the line open with the focus back in it.
      const end = () => {
        document.removeEventListener("pointerup", end, true);
        document.removeEventListener("pointercancel", end, true);
        setTimeout(() => {
          picking.current = false;
          input.current?.focus({ preventScroll: true });
        }, 0);
      };
      document.addEventListener("pointerup", end, true);
      document.addEventListener("pointercancel", end, true);
    },
  };
  const add = (tag: string) => {
    const known = uses.find((use) => use.key === tagKey(tag));
    onAdd(known?.label ?? cleanTag(tag));
  };
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <div className="text-body flex items-baseline gap-1.5">
        <label htmlFor={id} className="text-ink-faint shrink-0">
          tag
        </label>
        <input
          ref={input}
          id={id}
          type="text"
          autoComplete="off"
          autoCapitalize="off"
          enterKeyHint="done"
          placeholder={uses.length ? "a word, or pick one below" : "a word: 40C3, Gifts, Kitchen…"}
          className="text-ink placeholder:text-ink-faint min-w-0 flex-1 bg-transparent py-1 focus:shadow-none"
          value={typed}
          aria-describedby={nearLimit ? limitId : undefined}
          onChange={(event) => setTyped(withinLimit(event.target.value))}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              onClose();
            }
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            if (!tagKey(typed)) return onClose();
            add(typed);
            setTyped("");
          }}
          onBlur={() => {
            // A chip being pressed takes the tap: the line stays for its click (nothing typed is lost: the chip adds its
            // tag and what was typed stays in the field till then). Anywhere else closes it, and what was typed is
            // added, never lost.
            if (picking.current) return;
            if (tagKey(typed)) add(typed);
            onClose();
          }}
        />
      </div>
      {nearLimit && (
        <p id={limitId} className="text-small text-ink-faint tabular px-0.5">
          {length} of {MAX_TAG_LENGTH}
        </p>
      )}
      {offers.length > 0 && (
        <ChipRow label="Tags in use" wrap className="py-0">
          {offers.map((use) => (
            <ToggleChip
              key={use.key}
              // Folded (capture's recent first) the counts would read as a shuffled ranking: none.
              count={fold === undefined ? use.count : undefined}
              {...pick}
              onClick={() => {
                picking.current = false;
                onAdd(use.label);
                onClose();
              }}
            >
              <Hash className="text-ink-faint -mr-0.5" />
              {use.label}
            </ToggleChip>
          ))}
          {hidden > 0 && (
            <MoreChip
              hidden={hidden}
              // Keeps the focus in the line, as a chip's tap does: "N more" is part of picking, not leaving it.
              {...pick}
              onClick={() => {
                setUnfolded(true);
                input.current?.focus({ preventScroll: true });
              }}
            />
          )}
        </ChipRow>
      )}
    </div>
  );
}
