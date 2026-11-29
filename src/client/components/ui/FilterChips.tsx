import { type ReactNode, useRef } from "react";
import { cn } from "@/lib/cn";
import { useRoving } from "@/lib/roving";
import { Overline } from "./Overline";

/**
 * A row of chips: on phones it scrolls sideways under the thumb, edge to
 * edge, its ends fading while there is more that way (`fade-ends-x`), so no
 * chip is ever cut off without a cue; on desktop it wraps. For filters and
 * suggestions.
 */
export function ChipRow({
  label,
  children,
  className,
  wrap = false,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  /** Wrap onto rows on phones too, for a few suggestions to see at once rather than swipe through. */
  wrap?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useRoving(ref);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form fieldset.
    <div
      ref={ref}
      role="group"
      aria-label={label}
      className={cn(
        wrap
          ? "flex flex-wrap gap-2 py-1"
          : "no-scrollbar fade-ends-x -mx-5 flex gap-2 overflow-x-auto px-5 py-1 md:mx-0 md:flex-wrap md:overflow-visible md:mask-none md:px-0",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * A thin pause in a ChipRow on phones: after the chips picked when the page opened (which lead the row), and between
 * the kinds of chips after them.
 */
export function ChipDivider() {
  return <span aria-hidden className="bg-ink/10 mx-1 my-1.5 w-px shrink-0 self-stretch md:hidden" />;
}

/** One kind of filter in a desktop filter column: a quiet caption over its chips. */
export function FilterGroup({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useRoving(ref);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form fieldset.
    <div role="group" aria-label={label} className="flex flex-col gap-2.5">
      <Overline>{label}</Overline>
      <div ref={ref} className="flex flex-wrap gap-2">
        {children}
      </div>
    </div>
  );
}

/**
 * A plain group of chips where the row's phone scrolling isn't wanted (the New spool sheet's material, finish and
 * weight): one Tab stop, arrows walk the chips. `single`: one choice, so the arrows pick too.
 */
export function ChipGroup({
  label,
  children,
  className,
  single = false,
}: {
  label: string;
  children: ReactNode;
  className?: string;
  single?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useRoving(ref, single);
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group of toggle buttons, not a form fieldset.
    <div ref={ref} role="group" aria-label={label} className={cn("flex flex-wrap gap-2", className)}>
      {children}
    </div>
  );
}
