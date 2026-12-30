import { isOffTheBed } from "@shared/print-progress";
import { relativeTime } from "@shared/time";
import { Link } from "@tanstack/react-router";
import { OutcomeChip } from "@/components/builds/Outcome";
import { CutName } from "@/components/ui/CutName";
import { NoteFace } from "@/components/ui/NoteFace";
import { Photo } from "@/components/ui/Photo";
import type { ItemView } from "@/lib/items";
import { photoSrc } from "@/lib/previews";
import { useTimeText } from "@/lib/use-now";

/** What a picture needs: an id to fetch and a colour to hold its place. */
interface PhotoShape {
  id: string;
  color: string;
}

/** A build that printed a twist, as a quiet row: its picture if it has one, its title, how it went and when. */
export function PrintedRow({ build, fallback }: { build: ItemView; fallback?: PhotoShape | null }) {
  // Its newest picture (an attempt's, else its own), else the twist's, else its words on an index card: never a blank square.
  // Its newest photo: what came off the bed last.
  const photo =
    build.photos.reduce<(typeof build.photos)[number] | undefined>(
      (best, candidate) => (!best || candidate.createdAt > best.createdAt ? candidate : best),
      undefined,
    ) ??
    fallback ??
    undefined;
  const last = build.attempts.at(-1);
  const when = useTimeText((now) =>
    relativeTime(last?.finishedAt ?? last?.printedAt ?? build.startedAt ?? build.createdAt, now),
  );
  return (
    <li>
      <Link
        to="/builds/$buildId"
        params={{ buildId: build.id }}
        className="pressable focus-ring bg-cream shadow-soft hover:shadow-raised flex items-center gap-3 rounded-lg p-2"
      >
        {photo ? (
          <Photo
            src={photoSrc(photo.id, "thumb")}
            alt=""
            color={photo.color || undefined}
            className="size-14 shrink-0 rounded-md"
          />
        ) : (
          <span className="bg-note relative size-14 shrink-0 overflow-hidden rounded-md" aria-hidden>
            <NoteFace note={build.note.trim() || build.title?.trim() || "Untitled build"} compact />
          </span>
        )}
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <CutName className="text-body text-ink font-semibold">{build.title?.trim() || "Untitled build"}</CutName>
          <span className="flex items-center gap-2">
            {last ? <OutcomeChip outcome={last.outcome} offTheBed={isOffTheBed(last)} /> : null}
            <span className="text-small text-ink-faint">{last ? when : `Started ${when}`}</span>
          </span>
        </span>
      </Link>
    </li>
  );
}
