import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { useSettlingHeight } from "@/components/ui/HeldPlace";
import { cn } from "@/lib/cn";
import { unreadQuery } from "@/lib/unread-comments";

const UpkeepLine = lazy(() => import("./UpkeepLine"));
const CommentsLine = lazy(() => import("./CommentsLine"));

/**
 * What waits for you, in one place: the other person's new comment and the printer's chore due, as the two quiet
 * lines they are, side by side on a wide page (stacked on a narrow one) on one recessed wash, no shadow: a note on the
 * fridge, not a card, so the prints stay the first surface. Drawn only when a line is, or is on its way, so a day with
 * neither has no strip and no margin. It is as tall as it was with the same lines until their code has come, so the
 * prints under it never drop; each line comes by itself, so one that is there never goes away for the other.
 */
export function NeedsYou({ comments, upkeep }: { comments: boolean; upkeep: boolean }) {
  const threads = useQuery(unreadQuery).data?.threads.length;
  const unread = comments && !!threads;
  const strip = useSettlingHeight(`today-needs-you-${unread ? "comment" : ""}${upkeep ? "upkeep" : ""}`);
  return (
    <div
      ref={strip}
      className={cn(
        "bg-ink/4 mb-8 flex-col rounded-lg px-3 py-0.5 lg:flex-row lg:gap-8 [&>*]:min-w-0 lg:[&>*]:flex-1",
        unread || upkeep ? "flex min-h-12" : "hidden has-[a]:flex",
        // Two lines, one under the other: room for both on a first visit too.
        unread && upkeep && "max-lg:min-h-23",
      )}
    >
      <Suspense fallback={null}>{comments && <CommentsLine bare counted />}</Suspense>
      <Suspense fallback={null}>{upkeep && <UpkeepLine />}</Suspense>
    </div>
  );
}
