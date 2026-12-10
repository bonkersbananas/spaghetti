import { tagOffers } from "@shared/idea-tag-edits";
import { cleanTag, MAX_TAG_LENGTH, type TagUse, tagKey } from "@shared/idea-tags";
import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/cn";
import { ToggleChip } from "./Chip";
import { ChipRow } from "./FilterChips";
import { Hash } from "./Tags";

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
  className?: string;
}

/**
 * Adding a tag (decision 0100): a quiet line that reads like the "for" line ("tag ___"), with the tags in use under it
 * as chips, those that match what is typed first. A chip adds its tag in one tap and the line closes; Enter adds what is
 * typed and leaves the line open for another; Escape closes it, and leaving it adds what is typed and closes it. Loaded when it opens.
 */
export default function TagField({ uses, own, onAdd, onClose, className }: TagFieldProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const limitId = useId();
  // The limit is said before it bites: the field stops at it, so the last few characters show how many are left.
  const length = [...cleanTag(typed)].length;
  const nearLimit = length >= MAX_TAG_LENGTH - 6;
  const offers = tagOffers(uses, typed, own);
  useEffect(() => {
    input.current?.focus({ preventScroll: true });
  }, []);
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
            // A chip under it takes the tap (its pointerdown keeps the focus here). Anywhere else closes it, and what was
            // typed is added, never lost.
            if (tagKey(typed)) add(typed);
            onClose();
          }}
        />
        {nearLimit && (
          <span id={limitId} className="text-small text-ink-faint shrink-0 tabular-nums">
            {length} of {MAX_TAG_LENGTH}
          </span>
        )}
      </div>
      {offers.length > 0 && (
        <ChipRow label="Tags in use" wrap className="py-0">
          {offers.map((use) => (
            <ToggleChip
              key={use.key}
              count={use.count}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => {
                onAdd(use.label);
                onClose();
              }}
            >
              <Hash className="text-ink-faint -mr-0.5" />
              {use.label}
            </ToggleChip>
          ))}
        </ChipRow>
      )}
    </div>
  );
}
