import { outcomeLabel } from "@shared/attempts";
import { inlineTime } from "@shared/time";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { DeletedPhotos, DeletedThingRows, goesFor, thingLabel, useViewThing } from "@/components/deleted/DeletedThings";
import { EmptyPot } from "@/components/illustrations/EmptyPot";
import { PageHeader } from "@/components/shell/PageHeader";
import { Button } from "@/components/ui/Button";
import { EmptyState } from "@/components/ui/EmptyState";
import { BuildsIcon, UndoIcon } from "@/components/ui/icons";
import { MetaList } from "@/components/ui/MetaList";
import { Photo } from "@/components/ui/Photo";
import { Section } from "@/components/ui/Section";
import { RowSkeleton } from "@/components/ui/Skeleton";
import { deletedQuery, restoreDeletedAttempt, restoreDeletedItem, restoreDeletedThing } from "@/lib/deleted";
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
        <div className="flex max-w-2xl flex-col gap-3" aria-hidden>
          <RowSkeleton />
          <RowSkeleton />
        </div>
      ) : error ? (
        <EmptyState illustration={<EmptyPot />} title="The bin is out of reach">
          The list needs the connection. Nothing is lost.
        </EmptyState>
      ) : empty ? (
        <EmptyState illustration={<EmptyPot />} title="Nothing deleted lately">
          Whatever you delete waits here for a month first (ideas, builds, photos, files and the rest), so a missed Undo
          isn't the end.
        </EmptyState>
      ) : (
        <div className="flex max-w-2xl flex-col gap-10">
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
                    <li key={entry.id} className="flex items-center gap-3.5 py-2">
                      {entry.photoId ? (
                        <Photo src={photoSrc(entry.photoId, "thumb")} alt="" className="size-12 shrink-0 rounded-md" />
                      ) : (
                        <span className="bg-ink/5 text-ink-faint flex size-12 shrink-0 items-center justify-center rounded-md">
                          <BuildsIcon size={22} aria-hidden />
                        </span>
                      )}
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-body text-ink truncate font-semibold">{name.text}</span>
                        <MetaList className="text-small text-ink-faint">
                          <span>{entry.stage === "idea" ? "Idea" : "Build"}</span>
                          <span>deleted {inlineTime(entry.deletedAt)}</span>
                        </MetaList>
                        <span className="text-small text-ink-faint">{goesFor(entry.deletedAt)}</span>
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={UndoIcon}
                        disabled={readOnly}
                        aria-label={`Bring back ${name.text}`}
                        onClick={() =>
                          canEdit() &&
                          void restoreDeletedItem(queryClient, entry, () =>
                            entry.stage === "idea"
                              ? navigate({ to: "/ideas/$ideaId", params: { ideaId: entry.id } })
                              : navigate({ to: "/builds/$buildId", params: { buildId: entry.id } }),
                          )
                        }
                      >
                        Bring back
                      </Button>
                    </li>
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
                    <li key={entry.id} className="flex items-center gap-3.5 py-2">
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-body text-ink truncate font-semibold">Attempt of {of}</span>
                        <MetaList className="text-small text-ink-faint">
                          <span>
                            {outcomeLabel(entry.outcome) ??
                              (entry.endedAt == null ? "Was printing" : "Was off the bed")}
                          </span>
                          <span>printed {inlineTime(entry.printedAt)}</span>
                        </MetaList>
                        <span className="text-small text-ink-faint">{goesFor(entry.deletedAt)}</span>
                      </span>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={UndoIcon}
                        disabled={readOnly}
                        aria-label={`Bring back the attempt of ${of}`}
                        onClick={() =>
                          canEdit() &&
                          void restoreDeletedAttempt(queryClient, entry, () =>
                            navigate({ to: "/builds/$buildId", params: { buildId: entry.itemId } }),
                          )
                        }
                      >
                        Bring back
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </Section>
          )}
          {others.length > 0 && (
            <Section id="deleted-things" title="Files and the rest" count={others.length}>
              <DeletedThingRows things={others} readOnly={readOnly} onBack={bringBack} />
            </Section>
          )}
        </div>
      )}
    </>
  );
}
