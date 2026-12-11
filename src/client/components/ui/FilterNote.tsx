import type { ComponentPropsWithRef, ReactNode } from "react";
import { cn } from "@/lib/cn";

/**
 * The quiet line under a filter row while a filter hides ideas, so nothing seems lost: what it does in words ("All but
 * 40C3 · 23 hidden") and its actions as quiet words after it ("All but 40C3", "Show all").
 */
export function FilterNote({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <p className="text-small text-ink-soft flex flex-wrap items-center gap-x-1 gap-y-0.5" aria-live="polite">
      <span className="mr-3">{children}</span>
      {/* The actions keep together, and give back their pills' padding, so on a narrow screen they wrap as one line
          whose words start on the text's edge, not 8 px in. */}
      {actions && <span className="-mx-2 flex flex-wrap items-center gap-x-1">{actions}</span>}
    </p>
  );
}

/** One of `FilterNote`'s actions: quiet words, a 44 px tap. */
export function FilterNoteAction({ className, ...props }: ComponentPropsWithRef<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "pressable focus-ring touch-target text-ink hover:bg-ink/5 rounded-pill relative inline-flex h-7 items-center px-2 font-semibold",
        className,
      )}
      {...props}
    />
  );
}
