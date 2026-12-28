import { useQuery } from "@tanstack/react-query";
import { lazy, Suspense } from "react";
import { HeldPlace } from "@/components/ui/HeldPlace";
import { useKeepHeight } from "@/lib/held-height";
import { unreadQuery } from "@/lib/unread-comments";

const UpkeepLine = lazy(() => import("./UpkeepLine"));
const CommentsLine = lazy(() => import("./CommentsLine"));

/**
 * What waits for you, in one place: the other person's new comment and the printer's chore due, as the two quiet
 * lines they are, side by side on a wide page (stacked on a narrow one) on one recessed wash, no shadow: a note on the
 * fridge, not a card, so the prints stay the first surface. Drawn only when a line is (`has-[a]`), so a day with
 * neither has no strip and no margin. Its place is held while the lines' code comes, so the prints under it never drop.
 */
export function NeedsYou({ comments, upkeep }: { comments: boolean; upkeep: boolean }) {
  const unread = !!useQuery(unreadQuery).data?.threads.length;
  const keep = useKeepHeight("today-needs-you");
  return (
    <Suspense fallback={(upkeep || (comments && unread)) && <HeldPlace name="today-needs-you" className="mb-8 h-12" />}>
      <div
        ref={keep}
        className="bg-ink/4 mb-8 hidden flex-col rounded-lg px-3 py-0.5 has-[a]:flex lg:flex-row lg:gap-8 [&>*]:min-w-0 lg:[&>*]:flex-1"
      >
        {comments && <CommentsLine bare counted />}
        {upkeep && <UpkeepLine />}
      </div>
    </Suspense>
  );
}
