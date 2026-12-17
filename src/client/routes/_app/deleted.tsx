import { outcomeLabel } from "@shared/attempts";
import { thingsHeading } from "@shared/deleted";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
  DeletedPhotos,
  DeletedRow,
  DeletedThingRows,
  goesFor,
  thingLabel,
  useViewThing,
} from "@/components/deleted/DeletedThings";
import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { PageHeader } from "@/components/shell/PageHeader";
import { EmptyState } from "@/components/ui/EmptyState";
import { BuildsIcon } from "@/components/ui/icons";
import { linkLetter, NoteCardThumb } from "@/components/ui/NoteCardThumb";
import { Photo } from "@/components/ui/Photo";
import { Section } from "@/components/ui/Section";
import { RowSkeleton, Skeleton } from "@/components/ui/Skeleton";
import { deletedQuery, restoreDeletedAttempt, restoreDeletedItem, restoreDeletedThing } from "@/lib/deleted";
import { handOffFocus } from "@/lib/focus-handoff";
import { itemName } from "@/lib/item-name";
import { photoSrc } from "@/lib/previews";
import { canEdit, useReadOnly } from "@/lib/read-only";

export const Route = createFileRoute("/_app/deleted")({
  component: RecentlyDeleted,
});

function RecentlyDeleted() {
  const { data, isPending, error } = useQuery(deletedQuery);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const readOnly = useReadOnly();
  const viewThing = useViewThing();
  const things = data?.things ?? [];
  const photos = things.filter((thing) => thing.kind === "photo");
  const others = things.filter((thing) => thing.kind !== "photo");
  const empty = data && !data.items.length && !data.attempts.length && !things.length;
  const bringBack = (thing: (typeof things)[number]) =>
    canEdit() && void restoreDeletedThing(queryClient, thing, thingLabel(thing), viewThing(thing));

  return (
    <>
      <PageHeader title="Deleted" subtitle="Gone for good after 30 days." />
      {isPending ? (
        <div className="max-w-content flex flex-col gap-8" aria-hidden>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <Skeleton className="aspect-4/3 rounded-lg" />
            <Skeleton className="aspect-4/3 rounded-lg" />
            <Skeleton className="aspect-4/3 rounded-lg max-sm:hidden" />
          </div>
          <div className="flex flex-col gap-3">
            <RowSkeleton />
            <RowSkeleton />
            <RowSkeleton />
          </div>
        </div>
      ) : error ? (
        <EmptyState illustration={<EmptyPot />} title="The bin is out of reach">
          The list needs the connection. Nothing is lost.
        </EmptyState>
      ) : empty ? (
        <EmptyState illustration={<EmptyPot />} title="Nothing deleted lately">
          Whatever you delete waits here first, in case you miss the Undo.
        </EmptyState>
      ) : (
        <div
          className="max-w-content flex flex-col gap-12 md:gap-16"
          // A thing brought back leaves the list with its button: focus goes to the next Bring back, not to <body>.
          onClickCapture={(event) => {
            const button = (event.target as HTMLElement).closest("button");
            if (button && button === document.activeElement) handOffFocus(button, event.currentTarget, "button");
          }}
        >
          {photos.length > 0 && (
            <Section id="deleted-photos" title="Photos" count={photos.length}>
              <DeletedPhotos things={photos} readOnly={readOnly} onBack={bringBack} />
            </Section>
          )}
          {data && data.items.length > 0 && (
            <Section id="deleted-items" title="Ideas and builds" count={data.items.length}>
              <ul className="flex flex-col">
                {data.items.map((entry) => {
                  const name = itemName(entry);
                  return (
                    <DeletedRow
                      key={entry.id}
                      leading={
                        entry.photoId ? (
                          <Photo
                            src={photoSrc(entry.photoId, "thumb")}
                            alt=""
                            className="size-12 shrink-0 rounded-md"
                          />
                        ) : entry.stage === "idea" ? (
                          // A note-only idea as it is everywhere else in a row: its note card in miniature.
                          <span className="size-12 shrink-0">
                            <NoteCardThumb raised letter={linkLetter(entry.note)} />
                          </span>
                        ) : (
                          <span className="bg-ink/5 text-ink-faint flex size-12 shrink-0 items-center justify-center rounded-md">
                            <BuildsIcon size={22} aria-hidden />
                          </span>
                        )
                      }
                      name={name.text}
                      meta={[entry.stage === "idea" ? "Idea" : "Build", goesFor(entry.deletedAt)]}
                      readOnly={readOnly}
                      onBack={() =>
                        canEdit() &&
                        void restoreDeletedItem(queryClient, entry, () =>
                          entry.stage === "idea"
                            ? navigate({ to: "/ideas/$ideaId", params: { ideaId: entry.id } })
                            : navigate({ to: "/builds/$buildId", params: { buildId: entry.id } }),
                        )
                      }
                    />
                  );
                })}
              </ul>
            </Section>
          )}
          {data && data.attempts.length > 0 && (
            <Section id="deleted-attempts" title="Attempts" count={data.attempts.length}>
              <ul className="flex flex-col">
                {data.attempts.map((entry) => {
                  const of = entry.itemTitle?.trim() || "a build";
                  return (
                    <DeletedRow
                      key={entry.id}
                      leading={
                        <span className="bg-ink/5 text-ink-faint flex size-12 shrink-0 items-center justify-center rounded-md">
                          <BuildsIcon size={22} aria-hidden />
                        </span>
                      }
                      name={`Attempt of ${of}`}
                      meta={[
                        outcomeLabel(entry.outcome) ?? (entry.endedAt == null ? "Was printing" : "Was off the bed"),
                        goesFor(entry.deletedAt),
                      ]}
                      readOnly={readOnly}
                      onBack={() =>
                        canEdit() &&
                        void restoreDeletedAttempt(queryClient, entry, () =>
                          navigate({ to: "/builds/$buildId", params: { buildId: entry.itemId } }),
                        )
                      }
                    />
                  );
                })}
              </ul>
            </Section>
          )}
          {others.length > 0 && (
            <Section id="deleted-things" title={thingsHeading(others)} count={others.length}>
              <DeletedThingRows things={others} readOnly={readOnly} onBack={bringBack} />
            </Section>
          )}
        </div>
      )}
    </>
  );
}
