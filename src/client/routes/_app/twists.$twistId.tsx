import type { Twist } from "@shared/api";
import { checkLinkUrl } from "@shared/link-safety";
import { modelMarkOf } from "@shared/model-mark";
import { slicingOfSlice } from "@shared/slicing/model.ts";
import { nozzleSentence } from "@shared/slicing/words.ts";
import { DEFAULT_PRINTER } from "@shared/spools";
import { TWIST_CHANGES_MAX, TWIST_NAME_MAX, TWIST_NOTE_MAX } from "@shared/twists";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { SavedFileCard } from "@/components/builds/SlicerFile";
import { PlateCover } from "@/components/ideas/PlateCover";
import { Fusilli } from "@/components/illustrations/Fusilli";
import { DetailBar } from "@/components/shell/DetailBar";
import { PrintedRow } from "@/components/twists/PrintedRow";
import { sourceLine } from "@/components/twists/TwistCard";
import { TwistChanges } from "@/components/twists/TwistChanges";
import { ActionBar } from "@/components/ui/ActionBar";
import { Button, IconButton } from "@/components/ui/Button";
import { Caution } from "@/components/ui/Caution";
import { EmptyState } from "@/components/ui/EmptyState";
import { formatDuration, TextArea, TextField } from "@/components/ui/Field";
import { ArrowRightIcon, BuildsIcon, EditIcon, SlicerFileIcon, TrashIcon } from "@/components/ui/icons";
import { LinkCard } from "@/components/ui/LinkCard";
import { NoteField } from "@/components/ui/NoteField";
import { Photo } from "@/components/ui/Photo";
import { PullToGo } from "@/components/ui/PullToGo";
import { SaveStatus } from "@/components/ui/SaveStatus";
import { Section } from "@/components/ui/Section";
import { ShareLinkButton } from "@/components/ui/ShareLinkButton";
import { Skeleton } from "@/components/ui/Skeleton";
import { shortcutCaps, useHotkeys } from "@/lib/hotkeys";
import { useBuilds } from "@/lib/items";
import { useBackTo } from "@/lib/origin";
import { printerQuery } from "@/lib/pantry-queries";
import { preloaded } from "@/lib/preloaded";
import { hasPreview, photoSrc } from "@/lib/previews";
import { sessionQuery } from "@/lib/queries";
import { canEdit, useReadOnly } from "@/lib/read-only";
import { useStickyColumn } from "@/lib/sticky-column";
import { keepTwistModel, removeTwistModel } from "@/lib/twist-model";
import { printTwist } from "@/lib/twist-print";
import { deleteTwist, twistsQuery, updateTwist } from "@/lib/twists";
import { useLiveFields } from "@/lib/use-autosave";
import { useIsDesktop } from "@/lib/use-media-query";
import { useWhenIdle } from "@/lib/when-idle";

export const Route = createFileRoute("/_app/twists/$twistId")({
  component: TwistPage,
});

// Rendered from the loaded module, not through React.lazy, which held the sheet back ~300 ms after the tap even with
// its code in (lib/preloaded.ts). Its code (the STL reader) is fetched once the page is idle, or at the tap.
const adaptSheet = preloaded(() => import("@/components/twists/AdaptSheet"));
const warmAdaptSheet = () => adaptSheet.start();

const back = { to: "/twists", label: "Twists" } as const;

/** The quiet actions under the model: one style for a button and a link. */
const quietAction =
  "focus-ring text-small text-ink-soft hover:text-ink inline-flex min-h-11 items-center gap-1.5 rounded-md font-semibold";

function TwistPage() {
  const { twistId } = Route.useParams();
  const { data: twists, isPending } = useQuery(twistsQuery);
  const twist = twists?.find((t) => t.id === twistId);
  if (twist) return <TwistBody key={twist.id} twist={twist} />;
  return (
    <>
      <h1 className="sr-only">Twist</h1>
      <DetailBar back={back} />
      {isPending ? (
        <div className="flex flex-col gap-6 md:flex-row md:gap-10 lg:gap-14" aria-hidden>
          <Skeleton className="-mx-5 aspect-4/3 w-[calc(100%+2.5rem)] rounded-none md:mx-0 md:w-auto md:flex-2 md:rounded-xl" />
          <div className="flex flex-col gap-3 md:flex-3">
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        </div>
      ) : (
        <EmptyState
          illustration={<Fusilli />}
          title="This twist came undone"
          action={
            <Link to="/twists" className="focus-ring rounded-md">
              <Button variant="secondary" tabIndex={-1}>
                Back to twists
              </Button>
            </Link>
          }
        >
          It was deleted, or it never made it here.
        </EmptyState>
      )}
    </>
  );
}

function TwistBody({ twist }: { twist: Twist }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const readOnly = useReadOnly();
  const stickyColumn = useStickyColumn();
  const isDesktop = useIsDesktop();
  const { data: user } = useQuery(sessionQuery);
  const { items: allBuilds } = useBuilds();
  const printed = // The idea it came from counts once it has grown into a build.
    allBuilds.filter((build) => build.twistId === twist.id || build.id === twist.fromItemId);
  const [editingLink, setEditingLink] = useState(false);
  const [adapting, setAdapting] = useState(false);
  const [adaptAsked, setAdaptAsked] = useState(false);
  const AdaptSheet = adaptSheet.use()?.default;
  useWhenIdle(() => void warmAdaptSheet());
  if (adaptAsked && !AdaptSheet) void warmAdaptSheet();
  const { value, change, saveState } = useLiveFields(
    { name: twist.name, note: twist.note, sourceUrl: twist.source.url ?? "", changes: twist.changes },
    async (changes) => {
      // A name can't be blank: that change waits until there is one.
      const { name, ...rest } = changes;
      // The server keeps only https links to a real host: one that isn't (yet) stays on screen with its message and
      // is held back, so it can't make the name, note and changes typed beside it fail with it.
      if (rest.sourceUrl?.trim() && !checkLinkUrl(rest.sourceUrl)) delete rest.sourceUrl;
      const next = { ...rest, ...(name?.trim() ? { name: name.trim() } : {}) };
      if (Object.keys(next).length) await updateTwist(queryClient, twist.id, next);
    },
    { keepAs: `twist:${twist.id}` },
  );
  const photo = twist.source.photo;
  const model = twist.model;
  // No picture of the model's page: the plate picture of the model we keep is the cover, as on an idea.
  const plate = !photo && model && (model.hasThumb || hasPreview(model.id)) ? model : undefined;
  const mark = value.sourceUrl ? modelMarkOf(value.sourceUrl) : null;
  const subtitle = sourceLine(twist);

  // "Print it again": a build named for the twist, which remembers it, opens ready for its first attempt.
  const printLabel = printed.length ? "Print it again" : "Print it";
  // What will print, once the model is sliced: "Print it · 42 min · 13.2 g".
  const prefill = model?.slice?.status === "sliced" ? model.prefill : undefined;
  const printFigures = [
    prefill?.estimatedMinutes !== undefined ? formatDuration(prefill.estimatedMinutes) : "",
    prefill?.weightGrams !== undefined
      ? `${prefill.weightGrams.toLocaleString("en", { maximumFractionDigits: 1 })}\u00A0g`
      : "",
  ].filter(Boolean);
  // A file prints through the main nozzle: a slice for another size says so where it could be printed (decision 0057).
  const { data: printer } = useQuery(printerQuery);
  const printNote =
    model?.slice?.status === "sliced"
      ? nozzleSentence(slicingOfSlice(model.slice), (printer?.setup ?? DEFAULT_PRINTER).nozzles.main.diameter)
      : null;
  // A slice for a size that isn't fitted names its nozzle on the button, the weight left out on a phone to fit one line.
  const sliceNozzle = printNote && model?.slice?.status === "sliced" ? slicingOfSlice(model.slice).nozzle : null;
  const printWords = [
    printLabel,
    ...(sliceNozzle ? [`${sliceNozzle}\u00A0mm`] : []),
    ...(sliceNozzle && !isDesktop ? printFigures.slice(0, 1) : printFigures),
  ].join(" · ");
  function printIt() {
    if (!user || !canEdit(false)) return;
    const id = printTwist(queryClient, twist, value.name.trim() || twist.name, user.id);
    void navigate({ to: "/builds/$buildId", params: { buildId: id } });
  }

  // Escape goes where the back control goes: to the page this twist was opened from, else to Twists.
  const backTo = useBackTo(back);
  useHotkeys({
    twistBack: backTo.go,
    twistPrint: printIt,
  });

  function remove() {
    if (!canEdit(false)) return;
    deleteTwist(queryClient, twist);
    void navigate({ to: "/twists" });
  }

  return (
    <PullToGo back={back} title={value.name || "Twist"}>
      <article className="pb-6">
        <h1 className="sr-only">{value.name || "Twist"}</h1>
        <DetailBar back={back} title={value.name || "Twist"}>
          <SaveStatus state={saveState} className="mr-2" />
          <ShareLinkButton kind="twist" id={twist.id} title={value.name} what="twist" />
          <IconButton icon={TrashIcon} label="Delete twist" onClick={remove} disabled={readOnly} />
          {isDesktop && (
            <div className="ml-2 flex flex-col items-end gap-1.5">
              <Button
                variant="primary"
                icon={BuildsIcon}
                shortcut={shortcutCaps("twistPrint")}
                onClick={printIt}
                disabled={readOnly || !user}
              >
                {printWords}
              </Button>
              {printNote && <Caution className="max-w-sm">{printNote}</Caution>}
            </div>
          )}
        </DetailBar>
        <div className="flex flex-col gap-6 md:flex-row md:gap-10 lg:gap-14">
          {photo && (
            <div ref={stickyColumn} className="sticky-column md:min-w-0 md:flex-2">
              <Photo
                src={photoSrc(photo.id, "large")}
                alt={`The model, from ${twist.name}`}
                color={photo.color || undefined}
                className="-mx-5 aspect-4/3 w-[calc(100%+2.5rem)] md:mx-0 md:w-full md:rounded-xl"
              />
            </div>
          )}
          {plate && (
            <div ref={stickyColumn} className="sticky-column md:min-w-0 md:flex-2">
              <PlateCover file={plate} alt={`Slicer preview: ${twist.name}`} className="-mx-5 md:mx-0" />
            </div>
          )}
          <div className="max-w-content flex min-w-0 flex-col gap-6 md:flex-3 md:pt-2">
            <div className="flex flex-col gap-1">
              <TextArea
                appearance="title"
                aria-label="Name"
                placeholder="Name this twist"
                minRows={1}
                maxLength={TWIST_NAME_MAX}
                readOnly={readOnly}
                value={value.name}
                onChange={(event) => change({ name: event.target.value.replace(/\n/g, " ") })}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === "Escape") {
                    event.preventDefault();
                    event.currentTarget.blur();
                  }
                }}
              />
              {subtitle && <p className="text-small text-ink-faint">{subtitle}</p>}
            </div>

            {model && (
              <section id="model" aria-label="Model">
                <SavedFileCard
                  raised
                  file={model}
                  owner={readOnly ? undefined : { twistId: twist.id }}
                  onRemove={
                    readOnly || (model as { pending?: boolean }).pending
                      ? undefined
                      : () => removeTwistModel(queryClient, twist.id, model)
                  }
                />
              </section>
            )}

            <Section id="changes" title="What we changed" size="title" className="mt-6 md:mt-10">
              <TwistChanges
                changes={value.changes}
                readOnly={readOnly}
                onChange={(next) => change({ changes: next })}
              />
              {!readOnly && (
                // Adapting is rare: its code (the STL reader, the sheet) is fetched when it is first asked for.
                <div className="-mx-3 -mt-2 flex">
                  <Button
                    variant="quiet"
                    icon={SlicerFileIcon}
                    onClick={() => {
                      setAdaptAsked(true);
                      setAdapting(true);
                    }}
                  >
                    Adapt an STL
                  </Button>
                </div>
              )}
              {adaptAsked && AdaptSheet && (
                <AdaptSheet
                  open={adapting}
                  onOpenChange={setAdapting}
                  twistName={value.name}
                  room={TWIST_CHANGES_MAX - value.changes.length}
                  keeping={model?.name ?? null}
                  onKeep={(file) => void keepTwistModel(queryClient, twist.id, file)}
                  onAdapted={(made) =>
                    change((current) => ({
                      changes: [
                        ...current.changes,
                        ...made.map((line) => ({
                          id: crypto.randomUUID(),
                          kind: line.kind,
                          label: line.label,
                          value: line.value,
                          note: "adapted in the app",
                        })),
                      ],
                    }))
                  }
                />
              )}
            </Section>

            <NoteField
              label="Note"
              maxLength={TWIST_NOTE_MAX}
              value={value.note}
              onChange={(note) => change({ note })}
              readOnly={readOnly}
              placeholder="Why, what to watch for, what the lid wants…"
            />

            <div className="flex flex-col gap-2">
              {value.sourceUrl && mark && <LinkCard url={value.sourceUrl} model={mark} className="max-w-content" />}
              {(!value.sourceUrl || !mark || editingLink) && (
                <TextField
                  aria-label="Link"
                  value={value.sourceUrl}
                  type="url"
                  inputMode="url"
                  placeholder="Where the model is: https://makerworld.com/…"
                  readOnly={readOnly}
                  autoComplete="off"
                  error={
                    value.sourceUrl.trim() && !checkLinkUrl(value.sourceUrl)
                      ? "That needs to be a full https:// link. It isn't saved until it is."
                      : undefined
                  }
                  onChange={(event) => change({ sourceUrl: event.target.value })}
                />
              )}
              {/* One quiet style for the actions under the model. */}
              <div className="flex flex-wrap items-center gap-x-5">
                {value.sourceUrl && mark && !readOnly && !editingLink && (
                  <button type="button" onClick={() => setEditingLink(true)} className={quietAction}>
                    <EditIcon size={16} aria-hidden />
                    Change the link
                  </button>
                )}
                {twist.fromItemId && (
                  <Link to="/ideas/$ideaId" params={{ ideaId: twist.fromItemId }} className={quietAction}>
                    The idea it came from
                    <ArrowRightIcon size={16} aria-hidden />
                  </Link>
                )}
              </div>
            </div>

            {printed.length > 0 && (
              <Section id="printed" title="Printed" size="title" count={printed.length} className="mt-6 md:mt-10">
                <ul className="flex flex-col gap-2.5">
                  {printed.map((build) => (
                    <PrintedRow key={build.id} build={build} fallback={photo} />
                  ))}
                </ul>
              </Section>
            )}
          </div>
        </div>
        {!isDesktop && printNote && <div aria-hidden className="h-14" />}
        {!isDesktop && (
          <ActionBar surface="tray">
            {/* The caution sits on the tray itself, over the button: the tray is the surface, so no box of its own. */}
            <div className="flex min-w-0 flex-1 flex-col gap-2">
              {printNote && <Caution>{printNote}</Caution>}
              <Button
                variant="primary"
                size="lg"
                icon={BuildsIcon}
                className="min-w-0"
                disabled={readOnly || !user}
                onClick={printIt}
              >
                {printWords}
              </Button>
            </div>
          </ActionBar>
        )}
      </article>
    </PullToGo>
  );
}
