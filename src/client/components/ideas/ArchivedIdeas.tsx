import { useQueryClient } from "@tanstack/react-query";
import { IdeaTile } from "@/components/ideas/IdeaTile";
import { bringBackIdea } from "@/lib/archive";
import { useArchivedIdeas } from "@/lib/items";

/**
 * The ideas put away (decision 0094), opened from the foot of the inbox: the same small tiles, newest archived first,
 * under a quiet line. Not a second inbox: no cards, no groups, no filters, and a tile's menu offers Bring back.
 */
export default function ArchivedIdeas() {
  const queryClient = useQueryClient();
  const { items } = useArchivedIdeas();
  if (!items.length) return null;
  return (
    <section aria-label="Archived ideas" className="mt-3">
      <p className="text-small text-ink-faint mb-3 max-w-prose">
        Put away, not gone: search finds them, and “Bring back” puts one in the inbox where its date puts it. Newest
        archived first.
      </p>
      <ul data-picks aria-label="Archived" className="grid grid-cols-3 gap-2 md:grid-cols-5 md:gap-4 xl:grid-cols-6">
        {items.map((item) => (
          <IdeaTile
            key={item.id}
            item={item}
            headingLevel={3}
            menu={{ queued: false, onToggle: () => {}, onBringBack: () => bringBackIdea(queryClient, item) }}
          />
        ))}
      </ul>
    </section>
  );
}
