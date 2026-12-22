import type { JournalEntry as Entry, Item } from "@shared/api";
import { dateFormat } from "@shared/date-format";
import { fullTime } from "@shared/time";
import { Link } from "@tanstack/react-router";
import { PrinterIcon } from "@/components/ui/icons";
import { Photo } from "@/components/ui/Photo";
import { photoSrc } from "@/lib/previews";

const clock = (time: number) => dateFormat({ hour: "numeric", minute: "2-digit" }).format(time);
const weekday = (time: number) => dateFormat({ weekday: "short", day: "numeric" }).format(time);

/**
 * The other prints of a run of identical ones, under the newest one's card in the Journal: how many, then each as the
 * two things that differ, its picture and when, leading to that attempt in its build. One row on a phone, which scrolls
 * sideways when the run is longer than the screen is wide.
 */
export function SamePrints({ entries, item, at }: { entries: readonly Entry[]; item: Item; at: number }) {
  const sameDay = entries.every((entry) => new Date(entry.at).toDateString() === new Date(at).toDateString());
  return (
    <div className="flex flex-col gap-2 px-1.5 pt-1 pb-4">
      <p className="text-small text-ink-soft">
        {entries.length === 1 ? "And once more, the same print" : `And ${entries.length} more, the same print`}
      </p>
      <ul className="no-scrollbar fade-ends-x -mx-1.5 -my-1 flex gap-2 overflow-x-auto px-1.5 py-1 md:flex-wrap md:overflow-visible md:mask-none">
        {entries.map((entry) => {
          const number = item.attempts.findIndex((one) => one.id === entry.attemptId) + 1;
          const photo = item.photos.find((one) => one.attemptId === entry.attemptId);
          return (
            <li key={entry.key} className="shrink-0">
              <Link
                to="/builds/$buildId"
                params={{ buildId: item.id }}
                search={{ attempt: entry.attemptId ?? undefined }}
                aria-label={`Attempt ${number}, ${fullTime(entry.at)}`}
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
                <time
                  dateTime={new Date(entry.at).toISOString()}
                  className="text-caption text-ink-faint tabular whitespace-nowrap"
                >
                  {sameDay ? clock(entry.at) : weekday(entry.at)}
                </time>
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
