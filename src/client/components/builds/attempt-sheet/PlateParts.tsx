import type { Part } from "@shared/api";
import type { Outcome } from "@shared/attempts";
import { type AttemptPart, countsForOutcome } from "@shared/parts";
import { useRef } from "react";
import { CheckIcon, PlusIcon } from "@/components/ui/icons";
import { Stepper } from "@/components/ui/Stepper";
import { cn } from "@/lib/cn";

interface PlatePartsProps {
  /** The build's parts. Nothing is shown for a build without any. */
  parts: readonly Part[];
  value: readonly AttemptPart[];
  onChange: (value: AttemptPart[]) => void;
  outcome: Outcome | null;
}

/** What the number beside a part means at this point: pieces on the plate, then pieces that came out. */
function hint(outcome: Outcome | null) {
  if (outcome === null) return "How many are on the plate. They count once the print is done.";
  if (outcome === "failed") return "A spaghetti counts none. Raise a number if some pieces came out.";
  return "How many good pieces came out.";
}

/**
 * "What's on the plate": the build's parts as chips to tap, each with the count of good pieces that came out. One
 * plate can hold several parts, and a part can take several attempts; the counts feed each part's progress.
 */
export function PlateParts({ parts, value, onChange, outcome }: PlatePartsProps) {
  if (!parts.length) return null;
  const countOf = (partId: string) => value.find((entry) => entry.partId === partId)?.count;
  const toggle = (part: Part) =>
    onChange(
      countOf(part.id) === undefined
        ? [...value, { partId: part.id, count: outcome === "failed" ? 0 : 1 }]
        : value.filter((entry) => entry.partId !== part.id),
    );
  const setCount = (part: Part, count: number) =>
    onChange(value.map((entry) => (entry.partId === part.id ? { ...entry, count } : entry)));
  return (
    <fieldset className="flex flex-col gap-2.5" data-testid="plate-parts">
      <legend className="text-small text-ink-soft mb-2.5 px-0.5 font-semibold">
        What's on the plate <span className="text-ink-faint font-normal">· tap each part printed</span>
      </legend>
      {/* Each part is a capsule that flows, a few to a line on a phone too, so the photos stay near the top: the name
          toggles it (a check marks one on the plate), its stepper sits at the right edge only while it is. */}
      <div className="flex flex-wrap gap-1.5 md:gap-2">
        {parts.map((part) => {
          const count = countOf(part.id);
          const picked = count !== undefined;
          return (
            <div
              key={part.id}
              className={cn(
                "duration-fast rounded-pill flex max-w-full items-center gap-1 transition-colors",
                picked ? "bg-basil-soft text-basil-ink ring-basil/40 pr-1 ring-1 ring-inset" : "bg-ink/4 text-ink-soft",
              )}
            >
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => toggle(part)}
                className="pressable focus-ring text-small rounded-pill flex min-h-11 min-w-0 flex-1 items-center gap-1.5 pr-3.5 pl-3 text-left font-semibold md:min-h-8 md:pr-3"
              >
                {picked ? <CheckIcon size={14} weight="bold" aria-hidden /> : <PlusIcon size={14} aria-hidden />}
                <span className="truncate">{part.name}</span>
              </button>
              {picked && (
                <Stepper
                  label={`${part.name}, pieces`}
                  value={count}
                  max={999}
                  onChange={(next) => setCount(part, next)}
                />
              )}
            </div>
          );
        })}
      </div>
      {value.length > 0 && <p className="text-small text-ink-faint px-0.5">{hint(outcome)}</p>}
    </fieldset>
  );
}

/**
 * The counts that go with an outcome as it is picked: a spaghetti zeroes them, and coming back from one
 * brings back what was on the plate.
 */
export function useOutcomeCounts() {
  const onPlate = useRef<AttemptPart[]>([]);
  return (parts: readonly AttemptPart[], outcome: Outcome | null): AttemptPart[] => {
    if (outcome === "failed" && parts.some((entry) => entry.count > 0)) onPlate.current = [...parts];
    return countsForOutcome(parts, outcome, onPlate.current);
  };
}
