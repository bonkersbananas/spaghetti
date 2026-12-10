import { cn } from "@/lib/cn";

/* The mark of a tag, apart from Tags.tsx so a screen that only draws the mark does not load what that file imports. */

/** A small "#", the mark of a tag, drawn here so no icon joins a first load. */
export function Hash({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width="12"
      height="12"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      className={cn("shrink-0", className)}
    >
      <path d="M6.5 2.5 5 13.5M11 2.5 9.5 13.5M2.75 6h11M2.25 10.25h11" />
    </svg>
  );
}
