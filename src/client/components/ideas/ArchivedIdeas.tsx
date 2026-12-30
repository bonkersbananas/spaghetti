import { modelOf } from "@shared/model-mark";
import { inlineTime } from "@shared/time";
import { useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { coverPhoto } from "@/components/ui/Card";
import { linkLetter, NoteCardThumb } from "@/components/ui/NoteCardThumb";
import { Photo } from "@/components/ui/Photo";
import { Sheet } from "@/components/ui/Sheet";
import { TimeText } from "@/components/ui/TimeText";
import { bringBackIdea } from "@/lib/archive";
import { cn } from "@/lib/cn";
import { handOffFocus } from "@/lib/focus-handoff";
import { itemName } from "@/lib/item-name";
import { type ItemView, useArchivedIdeas } from "@/lib/items";
import { coverOf } from "@/lib/previews";

/**
 * The ideas put away (decision 0094), opened from the foot of the inbox: quiet rows of the same form as Started's, one
 * column on a phone and two from md, newest archived first. Not a second inbox: no cards, groups or filters.
 */
export default function ArchivedIdeas() {
  const { items } = useArchivedIdeas();
  if (!items.length) return null;
  return (
    <section aria-label="Archived ideas" className="mt-1 mb-4">
      <p className="text-small text-ink-faint mb-2">Put away, not gone. Search still finds them.</p>
      <ul data-picks aria-label="Archived" className="flex flex-col md:grid md:grid-cols-2 md:gap-x-8">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-1">
            <Row item={item} />
            <BringBack item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The same rows in a bottom sheet, for the phone's way in at the top of Ideas ("Archived 4"): what is put away is a
 * tap from the first screen, not three screens down. It closes itself when the last one is brought back.
 */
export function ArchivedSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { items } = useArchivedIdeas();
  return (
    <Sheet
      open={open && items.length > 0}
      onOpenChange={onOpenChange}
      title="Archived"
      description="Put away, not gone. Search still finds them."
    >
      <ul data-picks aria-label="Archived" className="flex flex-col pb-2">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-1">
            <Row item={item} />
            <BringBack item={item} />
          </li>
        ))}
      </ul>
    </Sheet>
  );
}

function Row({ item }: { item: ItemView }) {
  const name = itemName(item);
  const picture = coverPhoto(coverOf(item), "");
  return (
    <Link
      to="/ideas/$ideaId"
      params={{ ideaId: item.id }}
      className="pressable focus-ring hover:bg-ink/4 -mx-1.5 flex min-w-0 flex-1 items-start gap-3.5 rounded-lg p-1.5"
    >
      {picture ? (
        <Photo
          {...picture}
          frame={picture.fit ? "render-tile" : undefined}
          className={cn("size-12 shrink-0 rounded-md", picture.fit && "p-0.5")}
        />
      ) : (
        <span className="size-12 shrink-0 overflow-hidden rounded-md">
          <NoteCardThumb letter={linkLetter(item.note, modelOf(item))} />
        </span>
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "text-body line-clamp-2 break-words",
            name.titled ? "text-ink font-semibold" : "text-ink-soft font-medium",
          )}
        >
          {name.text}
        </span>
        <span className="text-small text-ink-faint">
          Archived {item.archivedAt ? <TimeText time={item.archivedAt} as={inlineTime} /> : ""}
        </span>
      </span>
    </Link>
  );
}

function BringBack({ item }: { item: ItemView }) {
  const queryClient = useQueryClient();
  return (
    <button
      type="button"
      onClick={(event) => {
        // The row leaves with its button: focus goes to the next row's, not to the top of the page.
        handOffFocus(event.currentTarget, event.currentTarget.closest("ul"), "button");
        bringBackIdea(queryClient, item);
      }}
      className="pressable focus-ring touch-target text-small text-ink-soft hover:text-ink relative mt-1.5 shrink-0 rounded-md px-2 py-1 font-semibold"
    >
      Bring back
    </button>
  );
}
