import { fieldsFor, type SheetFields, type SheetValue, toChanges, toFields, toValue } from "@shared/attempt-fields";
import type { Outcome } from "@shared/attempts";
import { offersFinishBuild } from "@shared/finish-too";
import { partsOnPlate } from "@shared/parts";
import { takenWith } from "@shared/photo-read";
import { isOffTheBed } from "@shared/print-progress";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SaveAsRecipe } from "@/components/recipes/SaveAsRecipe";
import { ActionMenuItem, MoreMenu } from "@/components/ui/ActionMenu";
import { Button } from "@/components/ui/Button";
import { CameraIcon, ImageIcon, PlusIcon, TrashIcon } from "@/components/ui/icons";
import { openLarge } from "@/components/ui/OpenLarge";
import { PhotoAddPair } from "@/components/ui/PhotoAddPair";
import { AddPhotoTile, PhotoThumb, useFilePicker } from "@/components/ui/PhotoTiles";
import { type SaveState, SaveStatus } from "@/components/ui/SaveStatus";
import { toast } from "@/components/ui/Toast";
import { Toggle } from "@/components/ui/Toggle";
import { deleteAttempt, finishBuild, queueFinish, saveAttemptChanges } from "@/lib/builds";
import { cn } from "@/lib/cn";
import { useHasCamera } from "@/lib/has-camera";
import { isMac } from "@/lib/hotkeys";
import { type AttemptView, addPhotosToItem, freshItemView, type ItemView, removePhoto } from "@/lib/items";
import { photoSrc } from "@/lib/previews";
import { useReadOnly } from "@/lib/read-only";
import { canBeRecipe } from "@/lib/recipes";
import { queueSlicerFile, removeSlicerFile } from "@/lib/slicer-files";
import { keepUnsent } from "@/lib/unsent";
import { useLiveFields } from "@/lib/use-autosave";
import { useIsDesktop } from "@/lib/use-media-query";
import { EstimateLine, elapsedIfPlausible } from "../Estimate";
import { OutcomeChip } from "../Outcome";
import { PhotoReadNote } from "../PhotoReadNote";
import { SavedFileCard } from "../SlicerFile";
import { AttemptFields } from "./AttemptFields";
import { useOutcomeCounts } from "./PlateParts";
import { SlicerFileSection, useSlicerFile } from "./SheetSlicerFile";
import { WhenField } from "./WhenField";

export function EditAttempt({
  item,
  attempt,
  open,
  onOpenChange,
  initialOutcome,
  incomingFile,
  footerHost,
  menuHost,
  ask,
  run,
  offerFinishBuild,
}: {
  item: ItemView;
  attempt: AttemptView;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Picked on the card of a print that is off the bed: the attempt is finished with it as the sheet opens. */
  initialOutcome?: Outcome | null;
  incomingFile?: { file: File; key: number } | null;
  /** Where the footer (Delete, the save state, Done) is drawn: the sheet's own footer. */
  footerHost: HTMLElement | null;
  /** Where its "…" menu is drawn: the sheet's header, top right, as the app's other menus. */
  menuHost: HTMLElement | null;
  /** Asked with the outcome, right above it: the printer's "which build is this?". */
  ask?: React.ReactNode;
  /** In a run of prints answered in place: Done goes on to the next one instead of closing. */
  run?: { more: number; stepped: boolean; onDone: (answered: boolean) => void };
  /** The answer sheet over another screen may offer "Finish build too" (decision 0090). */
  offerFinishBuild?: boolean;
}) {
  const queryClient = useQueryClient();
  // In a run the keyboard goes on from one print to the next: each one's answer takes the focus as it arrives (the
  // picked one if there is one), so 1/2/3 and ⌘/Ctrl+Enter work without a tap.
  const fieldsHost = useRef<HTMLDivElement>(null);
  const inRun = !!run;
  // biome-ignore lint/correctness/useExhaustiveDependencies: once per print shown (this component is keyed by it).
  useEffect(() => {
    if (!inRun) return;
    const radios = fieldsHost.current?.querySelectorAll<HTMLElement>('[role="radiogroup"] [role="radio"]');
    const target = [...(radios ?? [])].find((radio) => radio.getAttribute("aria-checked") === "true") ?? radios?.[0];
    target?.focus({ preventScroll: true });
  }, []);
  const isDesktop = useIsDesktop();
  const hasCamera = useHasCamera();
  const offline = useReadOnly(attempt.pending);
  const printing = attempt.outcome === null;
  // Offline, a print still printing can be finished (it is sent later); anything else saved is only for reading.
  const readOnly = offline ? (printing ? "finish" : "all") : undefined;
  // The fields follow the server's copy of the attempt (the other person's edit, the printer's report) except the
  // one being typed in, and a save sends only the fields changed here: each setting is a field of its own, sent
  // merged into the server's latest settings. While finishing offline nothing autosaves: what was typed waits for
  // the finish button (or for the connection, when it comes back and the usual autosave takes over).
  const server = useMemo(() => toFields(attempt), [attempt]);
  // The finish is queued (the button was pressed): what was typed goes out inside it, as what was added to the note,
  // so it stays held. Once the finish shows as done the attempt isn't "printing" any more, and without this the held
  // text would be sent again as a plain edit of the whole note, overwriting what the other person wrote meanwhile.
  const finishQueued = useRef(false);
  const latestSettings = useRef(attempt.settings);
  latestSettings.current = attempt.settings;
  const {
    value: fields,
    change: changeFields,
    saveState,
    flush,
  } = useLiveFields<SheetFields>(
    server,
    (changes, { key }) => {
      const { changes: send, settingsMerge } = toChanges(changes, latestSettings.current);
      return saveAttemptChanges(queryClient, item.id, attempt.id, send, settingsMerge, key);
    },
    {
      delay: 500,
      hold: readOnly === "finish" || finishQueued.current,
      keepAs: finishQueued.current ? undefined : `attempt:${attempt.id}`,
    },
  );
  const value = useMemo(() => toValue(fields), [fields]);
  const change = (next: Partial<SheetValue>) => changeFields((current) => fieldsFor(current, next));
  const camera = useFilePicker({ camera: true, onFiles: (files) => addPhotosToItem(item.id, files, attempt.id) });
  const library = useFilePicker({
    multiple: true,
    onFiles: (files) => addPhotosToItem(item.id, files, attempt.id),
  });
  const photos = item.photos.filter((photo) => photo.attemptId === attempt.id);
  const previous = item.attempts[attempt.number - 2];
  const outcomeCounts = useOutcomeCounts();
  const slicer = useSlicerFile({
    // Offline, a saved attempt's settings are only for reading: no file can go on it.
    open: open && !readOnly,
    settings: value.settings,
    onSettings: (settings) => change({ settings }),
    onReady: (draft, plate, prefill) => queueSlicerFile(item.id, attempt.id, draft, plate, prefill),
    onObjects: (objects) => {
      const found = partsOnPlate(objects, item.parts);
      if (found.length && !value.parts.length) change({ parts: outcomeCounts(found, value.outcome) });
    },
    incomingFile,
  });
  // Claude's read of the photo, while there is still a question: a suggestion only, the attempt has no outcome of its own.
  const read =
    attempt.outcome === null && !value.outcome && attempt.photoRead?.status === "read" ? attempt.photoRead : null;
  const reading = attempt.outcome === null && !value.outcome ? attempt.photoRead : null;
  // What is offered, marked "· suggested", whichever answer was picked: Claude's failure tags then the printer's tag,
  // and Claude's success notes.
  const claudeRead = attempt.photoRead?.status === "read" ? attempt.photoRead : null;
  const claudeTags = claudeRead?.failureTags ?? [];
  const suggestedFailureTags = [
    ...new Set([...claudeTags, ...(attempt.suggestedFailureTag ? [attempt.suggestedFailureTag] : [])]),
  ];
  // Claude's suggestions come along with an answer only while the print is being answered: once it has an outcome, they only
  // stay marked. Set as the sheet opens, so changing the answer in it still takes back what came with the first one.
  const answering = useRef(attempt.outcome === null);
  // "Finish build too": off by default, only while the answer is Worked, and cleared by any other answer.
  const [finishToo, setFinishToo] = useState(false);
  const finish = (outcome: Outcome) => {
    if (outcome !== "success") setFinishToo(false);
    // Finishing a print that was logged as it started: how long it took, if that's believable.
    const actual =
      printing && value.settings.actualMinutes === undefined
        ? elapsedIfPlausible(attempt.printedAt, value.settings.estimatedMinutes)
        : undefined;
    // Claude's tags and notes come only with the outcome Claude suggested; the printer's tag only with Spaghetti
    // (decision 0023). They are the person's to take off; the others stay offered, marked, one tap each.
    const taken = takenWith(outcome, value, {
      read: answering.current ? claudeRead : null,
      printerTag: attempt.suggestedFailureTag,
    });
    change({
      outcome,
      ...(value.parts.length ? { parts: outcomeCounts(value.parts, outcome) } : {}),
      ...taken,
      ...(actual !== undefined ? { settings: { ...value.settings, actualMinutes: actual } } : {}),
    });
  };
  const { estimatedMinutes, actualMinutes } = value.settings;
  // The outcome was picked on the card: take it as the sheet opens, once.
  const picked = useRef(false);
  useEffect(() => {
    if (open && initialOutcome && printing && !picked.current) {
      picked.current = true;
      finish(initialOutcome);
    }
  });

  // Offline a saved attempt is read-only, and what is said must match: "Saves when online" under dimmed fields promised
  // an edit that cannot be made. What is still on its way (an answer just picked) says so; otherwise it says why.
  const status: SaveState = readOnly === "all" && saveState === "idle" ? "waiting" : saveState;
  const statusLabels =
    readOnly === "all"
      ? { waiting: saveState === "idle" ? "Read-only while offline" : "Your last change saves when online" }
      : undefined;
  // Done, from the button or from ⌘/Ctrl+Enter in any field of the sheet.
  // Print B mounts with its button where A's was: a second tap or a held key meant for A must not skip B (or close the run).
  const arrivedAt = useRef(performance.now());
  // Not offered offline, nor while the print is still only on this device: the build is finished from its page then.
  const offersBuild =
    !!offerFinishBuild &&
    !readOnly &&
    !attempt.pending &&
    !item.pending &&
    offersFinishBuild(item, attempt, value.outcome);
  // The build is finished only once the answer is on the server, and only if it is still true there: nothing else came
  // onto the bed, nobody answered it differently. Otherwise the answer stands and the build stays open, said quietly.
  const finishWhenSaved = async () => {
    await flush();
    let asked = true;
    const fresh = await freshItemView(queryClient, item.id).catch(() => {
      asked = false;
      return null;
    });
    // Gone (deleted): nothing to say. Not asked (no connection): nothing is known, so nothing is claimed.
    if (!asked) {
      toast.message("Build left open", "The connection wasn't there to finish it. Finish it from its page.");
      return;
    }
    const mine = fresh?.attempts.find((other) => other.id === attempt.id);
    if (!fresh || !mine) return;
    if (mine.outcome !== "success") {
      toast.message(
        "Build left open",
        "The answer hasn't reached the server yet; it keeps trying. Finish it from its page.",
      );
      return;
    }
    if (!offersFinishBuild(fresh, mine, mine.outcome)) {
      toast.message(
        "Answer saved, build left open",
        "Something changed meanwhile. Finish it from its page when ready.",
      );
      return;
    }
    finishBuild(queryClient, fresh, { scroll: false });
  };
  const done = () => {
    if (run?.stepped && performance.now() - arrivedAt.current < 300) return;
    if (readOnly === "finish" && value.outcome) {
      finishQueued.current = true;
      queueFinish(item.id, attempt, { ...value, outcome: value.outcome });
      // The finish carries what was typed: kept as well, it would come back later as an old edit.
      keepUnsent(`attempt:${attempt.id}`, undefined);
    }
    if (finishToo && offersBuild) void finishWhenSaved();
    if (run) run.onDone(!!value.outcome);
    else onOpenChange(false);
  };
  // In a run, the button says what it does: leave this one waiting and go on, go on, or finish the run.
  const goesOn = !!run && run.more > 0;
  const doneLabel = goesOn ? (value.outcome ? "Next" : "Skip for now") : "Done";
  // "Finish the build too": a quiet choice. On a laptop it sits in the footer, left of Done, where nothing a thumb
  // could mistake it for is near; on a phone (and mid-run on a laptop, where the footer says how many wait) it is
  // under the tags, just above "Printed …", so a tap on Worked never lands on it.
  const inFooter = isDesktop && !goesOn;
  const finishToggle = offersBuild ? (
    <Toggle
      quiet
      checked={finishToo}
      onChange={setFinishToo}
      label="Finish the build too"
      hint="Moves it to the finished builds."
      oneLine={inFooter}
      // In the footer it is outside the fields' key handler: ⌘/Ctrl+Enter still finishes the answer from it.
      onKeyDown={(event) => {
        if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
        event.preventDefault();
        if (!event.repeat) done();
      }}
      className={cn("min-h-11 py-1", inFooter ? "md:mx-0 md:w-auto md:shrink-0 md:gap-2.5 md:px-0" : "mb-1")}
    />
  ) : null;
  const footer = (
    <>
      {/* On a phone the save status is a line of its own above Done, in the footer's normal flow, so it never covers
          what the sheet shows; on desktop it sits beside the button. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5 md:flex-row md:items-center md:justify-end md:gap-3">
        {inFooter && finishToggle}
        <SaveStatus
          state={status}
          labels={statusLabels}
          className={cn("max-md:justify-center max-md:self-stretch", !goesOn && "md:ml-auto")}
        />
        {/* On a phone the run's count (quiet) and the button share one row, as the build page's action bar does, so the
            footer is as tall as ever; on desktop they are items of the footer's own row. */}
        <div className="max-md:flex max-md:items-center max-md:gap-3 md:contents">
          {goesOn && (
            <p className="text-small text-ink-soft tabular shrink-0 md:mr-auto" aria-live="polite">
              {run.more} more waiting
            </p>
          )}
          <Button
            variant={printing && !value.outcome ? "secondary" : "primary"}
            size={isDesktop ? "md" : "lg"}
            className="max-md:min-w-0 max-md:flex-1"
            onClick={done}
            shortcut={[isMac ? "⌘" : "Ctrl", "Enter"]}
          >
            {readOnly === "finish" && value.outcome ? "Finish attempt" : doneLabel}
          </Button>
        </div>
      </div>
    </>
  );

  return (
    <>
      {/* The footer belongs to the sheet's frame, which stays put when stepping to another attempt: it is drawn there. */}
      {footerHost && createPortal(footer, footerHost)}
      {menuHost &&
        createPortal(
          <>
            {/* Rare, and a slip next to Done is costly: delete lives behind "…" in the header, away from Done. */}
            <MoreMenu label="More for this attempt" title="Attempt" description={`Attempt ${attempt.number}`} inSheet>
              <ActionMenuItem
                icon={TrashIcon}
                tone="danger"
                disabled={!!readOnly}
                onSelect={() => {
                  deleteAttempt(queryClient, item.id, attempt);
                  onOpenChange(false);
                }}
              >
                Delete attempt
              </ActionMenuItem>
            </MoreMenu>
          </>,
          menuHost,
        )}
      {camera.input}
      {library.input}
      {slicer.picker.input}
      {/* ⌘/Ctrl+Enter finishes the answer from any field; plain Enter stays the note's (it puts the field away). */}
      {/* A div, not a form: the recipe's own form sits inside, and its name field keeps its own keys. */}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: a key shortcut for the sheet's fields, not a control */}
      <div
        ref={fieldsHost}
        className="contents"
        onKeyDown={(event) => {
          if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey) || event.nativeEvent.isComposing) return;
          // A key held down is one press: it finishes this print, not this one and the next.
          if (event.repeat) return void event.preventDefault();
          if ((event.target as HTMLElement).closest("form")) return;
          event.preventDefault();
          done();
        }}
      >
        <AttemptFields
          outcomeLabel="How did it go?"
          readOnly={readOnly}
          outcome={value.outcome}
          onOutcome={finish}
          plate={{ parts: item.parts, value: value.parts, onChange: (parts) => change({ parts }) }}
          fromFile={attempt.file?.prefill}
          estimate={
            value.outcome && estimatedMinutes !== undefined && actualMinutes !== undefined ? (
              <EstimateLine estimated={estimatedMinutes} actual={actualMinutes} className="px-0.5" />
            ) : null
          }
          file={
            <SlicerFileSection
              state={slicer.state?.plate === null ? slicer.state : null}
              onPick={slicer.picker.open}
              onPlate={slicer.choosePlate}
              onAddUnknown={slicer.addUnknown}
              unknown={slicer.unknownFilaments}
              card={
                attempt.file ? (
                  <SavedFileCard
                    file={attempt.file}
                    filaments={attempt.settings.filaments}
                    owner={readOnly ? undefined : { itemId: item.id, attemptId: attempt.id }}
                    inSheet
                    onRemove={() => removeSlicerFile(queryClient, item.id, attempt)}
                  />
                ) : null
              }
            />
          }
          note={value.note}
          onNote={(note) => change({ note })}
          failureTags={value.failureTags}
          suggestedFailureTag={suggestedFailureTags}
          suggestedSuccessNotes={claudeRead?.successNotes}
          printerFailureTag={
            // The printer's tag is the printer's, unless Claude named it too and its answer is the one picked.
            attempt.suggestedFailureTag &&
            !(claudeTags.includes(attempt.suggestedFailureTag) && value.outcome === claudeRead?.outcome)
              ? attempt.suggestedFailureTag
              : undefined
          }
          suggestedOutcome={read?.outcome}
          outcomeHint={reading ? <PhotoReadNote read={reading} /> : null}
          ask={ask}
          beforeWhen={inFooter ? null : finishToggle}
          onFailureTags={(failureTags) => change({ failureTags })}
          successNotes={value.successNotes}
          onSuccessNotes={(successNotes) => change({ successNotes })}
          settings={value.settings}
          onSettings={(settings) => change({ settings })}
          previous={previous}
          suggestion={
            value.outcome === "success" &&
            !attempt.pending &&
            canBeRecipe({ outcome: value.outcome, settings: value.settings }) ? (
              <SaveAsRecipe
                source={{
                  id: attempt.id,
                  itemId: item.id,
                  number: attempt.number,
                  title: item.title,
                  settings: value.settings,
                }}
                disabled={!!readOnly}
              />
            ) : undefined
          }
          when={
            <WhenField
              starting={printing && !value.outcome}
              value={value.printedAt}
              onChange={(time) => change({ printedAt: time ?? Date.now() })}
            />
          }
          photos={
            !isDesktop && photos.length === 0 ? (
              // The same two wide tiles as logging a print has, for a thumb at the printer.
              <PhotoAddPair size="tile" onCamera={hasCamera ? camera.open : undefined} onLibrary={library.open} />
            ) : (
              <div className="-mx-5 flex gap-2.5 overflow-x-auto px-5 py-1 md:-mx-6 md:px-6">
                {photos.map((photo, index) => (
                  <PhotoThumb
                    key={photo.id}
                    src={photoSrc(photo.id, "thumb")}
                    alt={`Attempt photo ${index + 1}`}
                    color={photo.color || undefined}
                    busy={!!photo.upload}
                    onOpen={(event) =>
                      openLarge(event, {
                        photos,
                        start: index,
                        title: `Attempt ${attempt.number}`,
                        badge: <OutcomeChip outcome={attempt.outcome} offTheBed={isOffTheBed(attempt)} />,
                      })
                    }
                    confirmRemove
                    onRemove={offline && !photo.upload ? undefined : () => removePhoto(queryClient, photo)}
                  />
                ))}
                {hasCamera && <AddPhotoTile size="md" icon={CameraIcon} label="Take photo" onClick={camera.open} />}
                <AddPhotoTile
                  size="md"
                  icon={isDesktop ? PlusIcon : ImageIcon}
                  label={isDesktop ? "Add photos" : "Library"}
                  onClick={library.open}
                />
              </div>
            )
          }
        />
      </div>
    </>
  );
}
