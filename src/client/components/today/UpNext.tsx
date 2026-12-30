import { modelOf } from "@shared/model-mark";
import { Link } from "@tanstack/react-router";
import { Button } from "@/components/ui/Button";
import { CoverPicture } from "@/components/ui/CoverPicture";
import { ForLine } from "@/components/ui/ForField";
import { linkLetter, NoteCardThumb } from "@/components/ui/NoteCardThumb";
import { Section } from "@/components/ui/Section";
import { cn } from "@/lib/cn";
import { useForLine } from "@/lib/for-whom";
import { itemName } from "@/lib/item-name";
import type { ItemView } from "@/lib/items";
import { coverOf } from "@/lib/previews";
import { splitQueue } from "@/lib/up-next";

/** How many Today shows; the inbox has the whole queue. */
const FIRST = 3;

/** The queue's first ideas, in queue order. */
export function upNextIdeas(ideas: ItemView[]): ItemView[] {
  return splitQueue(ideas.filter((idea) => !idea.pending)).queue;
}

function Row({ item }: { item: ItemView }) {
  const cover = coverOf(item);
  const name = itemName(item);
  const forLine = useForLine();
  return (
    <Link
      to="/ideas/$ideaId"
      params={{ ideaId: item.id }}
      className="pressable focus-ring hover:bg-ink/4 -mx-1.5 flex items-center gap-3.5 rounded-lg p-1.5"
    >
      {/* The one cover rule, as under Pick up again: the photo, else the plate's picture, else the note card. */}
      {cover.kind === "note" ? (
        <span className="size-12 shrink-0" aria-hidden>
          <NoteCardThumb raised letter={linkLetter(item.note, modelOf(item))} />
        </span>
      ) : (
        <CoverPicture small cover={cover} inset="p-0.5" className="size-12 shrink-0 rounded-md" />
      )}
      <span className="flex min-w-0 flex-1 flex-col">
        <span
          className={cn(
            "text-body",
            name.titled ? "truncate" : "line-clamp-2 leading-snug",
            name.titled ? "text-ink font-semibold" : "text-ink-soft font-medium",
          )}
        >
          {name.text}
        </span>
        {forLine(item.forWhom) && (
          <span className="text-small text-ink-faint truncate">
            <ForLine text={forLine(item.forWhom) as string} />
          </span>
        )}
      </span>
    </Link>
  );
}

/** What to print soon: the first three of the Up next queue. Nothing is drawn when the queue is empty. */
export function UpNext({ ideas }: { ideas: ItemView[] }) {
  const queue = upNextIdeas(ideas);
  if (queue.length === 0) return null;
  return (
    <Section id="today-upnext" title="Up next" size="overline">
      <div className="flex flex-col gap-1">
        {queue.slice(0, FIRST).map((item) => (
          <Row key={item.id} item={item} />
        ))}
      </div>
      {queue.length > FIRST && (
        <Link to="/ideas" className="focus-ring self-start rounded-sm">
          <Button variant="quiet" size="sm" tabIndex={-1} className="-ml-3">
            All {queue.length} in Ideas
          </Button>
        </Link>
      )}
    </Section>
  );
}
