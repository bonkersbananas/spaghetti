import { cn } from "@/lib/cn";
import { LinkIcon } from "./icons";

/**
 * Under an untitled link idea's empty title field, where its placeholder is the name borrowed from its link
 * (shared/item-name.ts): one quiet line that says where the name came from, so the faint name reads as "not named yet,
 * type to name it" rather than as a disabled title. The shape of `ClaudeLine` ("Named by Claude"), with the link's
 * glyph in place of the sparkle. A name borrowed from the note has none: the note right below says those words, so the
 * title field only invites a title ("Add a title") and nothing is said twice.
 */
export function NameSourceLine({ className }: { className?: string }) {
  return (
    <p className={cn("text-small text-ink-faint flex items-center gap-1.5", className)}>
      <LinkIcon size={14} aria-hidden className="shrink-0" />
      Named from the link
    </p>
  );
}
