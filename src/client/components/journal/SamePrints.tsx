import type { JournalEntry as Entry, Item } from "@shared/api";
import { moreWords, runCaptions } from "@shared/same-print-words";
import { fullTime } from "@shared/time";
import { Link } from "@tanstack/react-router";
import { PrinterIcon } from "@/components/ui/icons";
import { Photo } from "@/components/ui/Photo";
import { photoSrc } from "@/lib/previews";

/**
 * The other prints of a run of identical ones, under the newest one's card in the Journal: how many, then each as the
 * two things that differ, its picture and when, leading to that attempt in its build. One row on a phone, which scrolls
 * sideways when the run is longer than the screen is wide.
 */
export function SamePrints({
  entries,
  item,
  at,
  group,
}: {
  entries: readonly Entry[];
  item: Item;
  /** When the card's own print was. */
  at: number;
  /** The Journal heading they are under. */
  group: "day" | "week";
}) {
  const captions = runCaptions(
    entries.map((entry) => entry.at),
    at,
    group,
  );
  return (
    <div className="flex flex-col gap-2 px-4 pt-1 pb-4">
      <p className="text-small text-ink-soft">{moreWords(entries.length, at, group)}</p>
      <ul className="no-scrollbar fade-ends-x -mx-4 -my-1 flex gap-2 overflow-x-auto px-4 py-1 md:flex-wrap md:overflow-visible md:mask-none">
        {entries.map((entry, index) => {
          const caption = captions[index];
          const number = item.attempts.findIndex((one) => one.id === entry.attemptId) + 1;
          const photo = item.photos.find((one) => one.attemptId === entry.attemptId);
          return (
            <li key={entry.key} className="shrink-0">
              <Link
                to="/builds/$buildId"
                params={{ buildId: item.id }}
                search={{ attempt: entry.attemptId ?? undefined }}
                className="pressable focus-ring flex w-14 flex-col items-center gap-1 rounded-md"
              >
                {photo ? (
                  <Photo
                    src={photoSrc(photo.id, "thumb")}
                    alt=""
                    color={photo.color || undefined}
                    className="size-14 rounded-md"
                  />
                ) : (
                  <span className="bg-ink/5 text-ink-faint flex size-14 items-center justify-center rounded-md">
                    <PrinterIcon size={22} aria-hidden />
                  </span>
                )}
                <span className="sr-only">Attempt {number}, </span>
                <time
                  dateTime={new Date(entry.at).toISOString()}
                  title={fullTime(entry.at)}
                  className="text-caption text-ink-faint tabular flex flex-col items-center whitespace-nowrap"
                >
                  {caption?.day && <span>{caption.day}</span>}
                  {caption?.time && <span>{caption.time}</span>}
                </time>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
