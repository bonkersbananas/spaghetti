import type { Outcome } from "@shared/attempts";
import { recentTagUses, withoutTag, withTag } from "@shared/idea-tag-edits";
import { itemName } from "@shared/item-name";
import { suggestTags } from "@shared/tag-suggest";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { OutcomePicker } from "@/components/builds/Outcome";
import { Button } from "@/components/ui/Button";
import { Caution } from "@/components/ui/Caution";
import { ToggleChip } from "@/components/ui/Chip";
import { TextArea } from "@/components/ui/Field";
import { ChipRow } from "@/components/ui/FilterChips";
import { CameraIcon, ImageIcon, PlusIcon } from "@/components/ui/icons";
import { Kbd } from "@/components/ui/Kbd";
import { PhotoAddPair } from "@/components/ui/PhotoAddPair";
import { AddPhotoTile, PhotoThumb, useFilePicker } from "@/components/ui/PhotoTiles";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Sheet } from "@/components/ui/Sheet";
import { TagOffer } from "@/components/ui/TagOffer";
import { TagButton, TagChip } from "@/components/ui/Tags";
import { toast } from "@/components/ui/Toast";
import { loadTagField, tagField } from "@/components/ui/tag-field-load";
import { printingAttempts, usePrintingNow } from "@/lib/builds";
import { type CaptureTarget, type SheetTarget as Target, useCapture } from "@/lib/capture";
// Here before a capture that can't be kept needs it, perhaps without a signal (lib/capture.tsx loads it then).
import "@/lib/capture-return";
import { cn } from "@/lib/cn";
import { useHasCamera } from "@/lib/has-camera";
import { useBuilds, useIdeas } from "@/lib/items";
import { keyboardProxy, releaseKeyboard } from "@/lib/keyboard-proxy";
import { photoSrc } from "@/lib/previews";
import { sessionQuery } from "@/lib/queries";
import { useIsDesktop } from "@/lib/use-media-query";
import { useWarmSoon } from "@/lib/warm-soon";

/** Only a print that went wrong asks what, so the tags load then. */
const FailureTags = lazy(() => import("@/components/builds/FailureTags"));

/**
 * What a capture could be added to instead of a new idea, by context: the idea or build on
 * screen, the print running now (on its build's page, or anywhere). It is only offered, as the
 * second segment: the sheet always opens on "New idea".
 */
function useCaptureTarget(): Target {
  const { pageItem, aim, returned } = useCapture();
  const printingNow = usePrintingNow();
  // Back because it couldn't be kept: to where it was going.
  if (returned && returned.kind !== "idea") return returned;
  // Opened from "Snap this print": that print, whatever else is on the bed or on screen.
  if (aim) return { kind: "attempt", itemId: aim.itemId, attemptId: aim.attemptId, name: aim.name, number: aim.number };
  if (pageItem?.printing) {
    return {
      kind: "attempt",
      itemId: pageItem.id,
      attemptId: pageItem.printing.attemptId,
      name: pageItem.title || "this build",
      number: pageItem.printing.number,
    };
  }
  if (pageItem) {
    const isBuild = pageItem.stage !== "idea";
    return {
      kind: "item",
      itemId: pageItem.id,
      // Its one name (shared/item-name.ts), or "this idea" when it has nothing to be called by.
      name: itemName(pageItem).from === "none" ? (isBuild ? "this build" : "this idea") : itemName(pageItem).text,
      isBuild,
    };
  }
  if (printingNow) {
    return {
      kind: "attempt",
      itemId: printingNow.item.id,
      attemptId: printingNow.attempt.id,
      name: printingNow.item.title || "the build",
      number: printingNow.attempt.number,
    };
  }
  return { kind: "idea" };
}

/**
 * Capture in under ten seconds: a photo, a note, or both. Saving closes the
 * sheet at once; the idea lands at the top of the inbox while its photos
 * upload in the background. Closing keeps the draft.
 *
 * It always opens on "New idea", from the sidebar, the C hotkey, the + button, a drop or a paste.
 * On an idea's or build's page, or while something prints, a second segment offers "This idea",
 * "This build" or "This print" (which can finish the print), one tap away.
 */
export function CaptureSheet() {
  const {
    open,
    setOpen,
    draft,
    setDraft,
    photos,
    addFiles,
    removePhoto,
    save,
    saveTo,
    aim,
    printDraft,
    setPrintDraft,
    draftTags,
    setDraftTags,
    returned,
  } = useCapture();
  // Suggested tags dismissed in this capture (decision 0101): sent with it, so its page never offers them either.
  const [draftDismissed, setDraftDismissed] = useState<string[]>([]);
  const isDesktop = useIsDesktop();
  const hasCamera = useHasCamera();
  const navigate = useNavigate();
  const pathname = useLocation({ select: (location) => location.pathname });
  const camera = useFilePicker({ camera: true, onFiles: addFiles });
  const library = useFilePicker({ multiple: true, onFiles: addFiles });
  const found = useCaptureTarget();
  const { items: builds } = useBuilds();
  const prints = printingAttempts(builds);
  // With several prints on the bed, "This print" can be any of them: the one the sheet picked is only the start.
  const [pickedPrint, setPickedPrint] = useState<string | null>(null);
  const chosen = found.kind === "attempt" ? prints.find((p) => p.attempt.id === pickedPrint) : undefined;
  const auto: Target = chosen
    ? {
        kind: "attempt",
        itemId: chosen.item.id,
        attemptId: chosen.attempt.id,
        name: chosen.item.title || "the build",
        number: chosen.attempt.number,
      }
    : found;
  const [asIdea, setAsIdea] = useState(!aim);
  // Each time it opens, it starts on "New idea" again.
  useEffect(() => {
    if (!open) {
      setAsIdea(true);
      setPickedPrint(null);
    } else if (aim || (returned && returned.kind !== "idea")) setAsIdea(false);
  }, [open, aim, returned]);
  // A restored draft opens with the caret after its last word (autofocus alone leaves it at the start), until the
  // person places it themselves.
  const caretAtEnd = useRef(true);
  useEffect(() => {
    if (!open) caretAtEnd.current = true;
  }, [open]);
  const placeCaret = useCallback((note: HTMLTextAreaElement | null) => {
    if (note && caretAtEnd.current) note.setSelectionRange(note.value.length, note.value.length);
  }, []);
  // On a phone the note takes focus once the sheet has finished sliding up, so nothing jumps under the thumb; on a
  // laptop it autofocuses at once. A control tapped meanwhile keeps the focus. The keyboard is already up by then:
  // the tab bar's + focused a stand-in inside its tap (iOS raises the keyboard only there, lib/keyboard-proxy.ts),
  // and the focus goes from it straight to the note, so the keyboard stays.
  // Once it is typing, the note has fewer rows so it stays in view above a keyboard; it stays that way until the
  // sheet closes, so a tap on Take photo is never moved by the keyboard going down. With the keyboard coming up with
  // the sheet, it rises already so.
  const [typing, setTyping] = useState(false);
  useLayoutEffect(() => {
    if (!open) setTyping(false);
    else if (!isDesktop && keyboardProxy()) setTyping(true);
  }, [open, isDesktop]);
  useEffect(() => {
    if (!open || isDesktop) return;
    let timer = 0;
    let sheet: Element | null | undefined;
    // A tap in the sheet before it has settled is where the person wants to be: the note doesn't take over. Unless
    // it is on a field, the keyboard goes down (a photo tile opens the camera).
    let tapped = false;
    const onDown = (event: PointerEvent) => {
      const dialog = document.querySelector("[data-capture]")?.closest("[role=dialog]");
      if (!(event.target instanceof Element) || !dialog?.contains(event.target)) return;
      tapped = true;
      if (!event.target.closest("textarea, input:not([type=file])")) releaseKeyboard();
    };
    const focusNote = () => {
      clearTimeout(timer);
      sheet?.removeEventListener("transitionend", onEnd);
      if (tapped) return;
      const note = document.querySelector<HTMLTextAreaElement>("[data-capture] textarea");
      if (!note) return;
      // From the stand-in straight to the note: nothing between them, or the keyboard would go down. What was typed
      // into the stand-in comes along, through the editing command so that the note's onChange sees it as typing.
      const held = document.activeElement;
      const typed = keyboardProxy()?.value;
      if (!held || held === document.body || held === sheet || held === keyboardProxy()) {
        note.focus({ preventScroll: true });
        if (typed && document.activeElement === note) document.execCommand("insertText", false, typed);
      }
    };
    const onEnd = (event: Event) => {
      if (event.target === sheet && (event as TransitionEvent).propertyName === "transform") focusNote();
    };
    // Typing before the sheet has settled: the note takes over at once.
    const proxy = keyboardProxy();
    proxy?.addEventListener("input", focusNote, { once: true });
    document.addEventListener("pointerdown", onDown, true);
    const frame = requestAnimationFrame(() => {
      sheet = document.querySelector("[data-capture]")?.closest("[role=dialog]");
      sheet?.addEventListener("transitionend", onEnd);
      timer = window.setTimeout(focusNote, 600);
    });
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(timer);
      proxy?.removeEventListener("input", focusNote);
      document.removeEventListener("pointerdown", onDown, true);
      sheet?.removeEventListener("transitionend", onEnd);
      // Closed before the note took over: the keyboard goes down with the sheet.
      releaseKeyboard();
    };
  }, [open, isDesktop]);
  const target: Target = asIdea ? { kind: "idea" } : auto;
  // The answer picked for this print, kept in the capture's draft (closing the sheet doesn't lose it).
  const mine = target.kind === "attempt" && printDraft?.attemptId === target.attemptId ? printDraft : null;
  const outcome: Outcome | null = mine?.outcome ?? null;
  const failureTags = mine?.failureTags ?? [];
  const setAnswer = (next: Outcome | null, tags: string[]) => {
    if (target.kind !== "attempt") return;
    setPrintDraft(next || tags.length ? { attemptId: target.attemptId, outcome: next, failureTags: tags } : null);
  };
  // What the printer thinks went wrong, offered first among the tags.
  const suggestedFailure =
    target.kind === "attempt"
      ? builds.flatMap((b) => b.attempts).find((a) => a.id === target.attemptId)?.suggestedFailureTag
      : null;
  const canSave = !!draft.trim() || photos.length > 0 || (target.kind === "attempt" && !!outcome);

  function onSave() {
    if (target.kind === "idea") {
      const id = save(draftDismissed);
      setDraftDismissed([]);
      if (id && pathname !== "/ideas") {
        toast.action(
          "Saved to Ideas",
          {
            label: "View",
            onClick: () => navigate({ to: "/ideas/$ideaId", params: { ideaId: id } }),
          },
          undefined,
          "captured",
        );
      }
      return;
    }
    const to: Exclude<CaptureTarget, { kind: "idea" }> =
      target.kind === "attempt"
        ? {
            kind: "attempt",
            itemId: target.itemId,
            attemptId: target.attemptId,
            outcome,
            failureTags: outcome === "success" ? [] : failureTags,
          }
        : { kind: "item", itemId: target.itemId };
    if (!saveTo(to, target)) return;
    setDraftDismissed([]);
    const here = pathname.endsWith(target.itemId);
    const message =
      target.kind === "attempt"
        ? outcome
          ? `Attempt ${target.number} finished`
          : `Added to attempt ${target.number}`
        : `Added to ${target.name}`;
    if (here) toast.success(message, undefined, "captured");
    else {
      const isIdea = target.kind === "item" && !target.isBuild;
      toast.action(
        message,
        {
          label: "View",
          onClick: () =>
            isIdea
              ? navigate({ to: "/ideas/$ideaId", params: { ideaId: target.itemId } })
              : navigate({ to: "/builds/$buildId", params: { buildId: target.itemId } }),
        },
        undefined,
        "captured",
      );
    }
  }

  const title =
    target.kind === "idea" ? "New idea" : target.kind === "attempt" ? "Add to the print" : `Add to ${target.name}`;
  const description =
    target.kind === "idea"
      ? "Titles can wait. Just get it down."
      : target.kind === "attempt"
        ? `${target.name}, attempt ${target.number}, is printing.`
        : target.isBuild
          ? "Photos join the build, the note goes into its notes."
          : "Photos join the idea, the note goes into its notes.";
  const saveLabel =
    target.kind === "idea"
      ? "Save idea"
      : target.kind === "attempt"
        ? outcome
          ? "Finish print"
          : "Add to print"
        : target.isBuild
          ? "Add to build"
          : "Add to idea";

  return (
    <Sheet
      open={open}
      onOpenChange={setOpen}
      title={title}
      // With the segment ("New idea" · "This print") the sheet's head, it says what the sheet is: the title stays for
      // screen readers only, and the warm line sits right under it.
      lead={
        auto.kind !== "idea" ? (
          <SegmentedControl
            label="Where it goes"
            labelHidden
            options={[
              { value: "idea", label: "New idea" },
              {
                value: "here",
                label: auto.kind === "attempt" ? "This print" : auto.isBuild ? "This build" : "This idea",
              },
            ]}
            value={asIdea ? "idea" : "here"}
            onChange={(value) => setAsIdea(value === "idea")}
            className="w-full md:max-w-sm"
          />
        ) : undefined
      }
      description={description}
      footer={
        <>
          {isDesktop && (
            <span className="text-caption text-ink-faint mr-auto inline-flex items-center gap-1.5">
              <Kbd keys={["Enter"]} /> saves <span aria-hidden>·</span> <Kbd keys={["Shift", "Enter"]} /> new line
            </span>
          )}
          <Button
            variant="primary"
            size={isDesktop ? "md" : "lg"}
            fullWidth={!isDesktop}
            disabled={!canSave}
            onClick={onSave}
          >
            {saveLabel}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4" data-capture>
        {camera.input}
        {library.input}
        {!asIdea && auto.kind === "attempt" && prints.length > 1 && (
          // Several prints: which one is this photo of? Named by the build; the first is where the sheet started.
          <ChipRow label="Which print">
            {prints.map(({ item, attempt }) => (
              <ToggleChip
                key={attempt.id}
                selected={attempt.id === auto.attemptId}
                onClick={() => setPickedPrint(attempt.id)}
              >
                {item.title || "Untitled build"}
                {/* The attempt only when two prints are of one build; elsewhere "· 2" reads like a count. */}
                {prints.some((other) => other.item.id === item.id && other.attempt.id !== attempt.id)
                  ? ` · attempt ${attempt.number}`
                  : ""}
              </ToggleChip>
            ))}
          </ChipRow>
        )}
        {returned && (
          <div role="status">
            <Caution>
              {`This ${isDesktop ? "device" : "phone"} is full, so this isn't saved yet. Free up some space, or save it when there's a signal.`}
            </Caution>
          </div>
        )}
        {photos.length > 0 ? (
          <div className="-mx-5 flex gap-2.5 overflow-x-auto px-5 pt-1 pb-1 md:-mx-6 md:px-6">
            {photos.map((photo, index) => (
              <PhotoThumb
                key={photo.id}
                src={photoSrc(photo.id, "thumb")}
                alt={`Photo ${index + 1}`}
                color={photo.processed?.color}
                busy={!photo.processed}
                onRemove={() => removePhoto(photo.id)}
              />
            ))}
            {hasCamera && <AddPhotoTile size="md" icon={CameraIcon} label="Take photo" onClick={camera.open} />}
            <AddPhotoTile
              size="md"
              icon={isDesktop ? PlusIcon : ImageIcon}
              label={isDesktop ? "Add" : "Library"}
              onClick={library.open}
            />
          </div>
        ) : isDesktop ? (
          <AddPhotoTile icon={ImageIcon} label="Drop, paste or choose photos" onClick={library.open} />
        ) : (
          <PhotoAddPair size="tile" onCamera={camera.open} onLibrary={library.open} />
        )}
        <TextArea
          appearance="plain"
          aria-label="Note"
          placeholder={
            target.kind === "idea"
              ? "What's the idea? A link, a measurement, a half-thought…"
              : target.kind === "attempt"
                ? "A line about the print: how it looks, what you noticed…"
                : "A note to add: a measurement, a link, what to try…"
          }
          minRows={isDesktop ? 4 : typing ? 2 : 3}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          ref={placeCaret}
          autoFocus={isDesktop}
          onFocus={(event) => {
            placeCaret(event.currentTarget);
            if (!isDesktop) setTyping(true);
          }}
          onPointerDown={() => {
            caretAtEnd.current = false;
          }}
          enterKeyHint={isDesktop ? undefined : "enter"}
          onKeyDown={(event) => {
            caretAtEnd.current = false;
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            // Desktop: Enter saves, Shift+Enter is a new line. Anywhere: Cmd/Ctrl+Enter saves.
            if ((isDesktop && !event.shiftKey) || event.metaKey || event.ctrlKey) {
              event.preventDefault();
              if (canSave) onSave();
            }
          }}
        />
        {target.kind === "idea" && (
          <CaptureTags
            tags={draftTags}
            onChange={setDraftTags}
            draft={draft}
            dismissed={draftDismissed}
            onDismiss={setDraftDismissed}
          />
        )}
        {target.kind === "attempt" && (
          <div className="flex flex-col gap-2.5">
            <p className="text-small text-ink-soft px-0.5 font-semibold">Done printing? How did it go?</p>
            <OutcomePicker
              size="md"
              value={outcome}
              onChange={(next) => {
                const picked = outcome === next ? null : next;
                // The printer's guess starts picked with Spaghetti only (a tap takes it off), and leaves with it if
                // untouched, as in the attempt sheet.
                const guess = picked === "failed" && suggestedFailure && !failureTags.length;
                const untouched = picked !== "failed" && suggestedFailure && failureTags.join() === suggestedFailure;
                setAnswer(picked, guess ? [suggestedFailure] : untouched ? [] : failureTags);
              }}
            />
            {/* The same question the attempt sheet asks, right here: a failure is recorded without a trip to the build. */}
            {(outcome === "failed" || outcome === "partial") && (
              <Suspense fallback={null}>
                <FailureTags
                  outcome={outcome}
                  value={failureTags}
                  onChange={(tags) => setAnswer(outcome, tags)}
                  suggested={suggestedFailure ?? undefined}
                />
              </Suspense>
            )}
          </div>
        )}
      </div>
    </Sheet>
  );
}

/**
 * A tag for the new idea, only if wanted (decision 0100): nothing but a quiet "Tag" under the note, out of Save's way;
 * it opens the `TagField` line, and the tags picked show as chips beside it until the idea is saved.
 */
function CaptureTags({
  tags,
  onChange,
  draft,
  dismissed,
  onDismiss,
}: {
  tags: string[];
  onChange: (tags: string[]) => void;
  draft: string;
  /** Dismissed in this capture: sent with it, so the idea's page never offers them either. */
  dismissed: string[];
  onDismiss: (keys: string[]) => void;
}) {
  const [tagging, setTagging] = useState(false);
  // "Tag" opens its field at once: the code comes with the sheet, not with the tap (a pointer-enter is no warning on a phone).
  useWarmSoon(loadTagField);
  // Suggested tags (decision 0101), before Save: the words being typed name a tag in use, or this capture continues a
  // burst after one the person tagged (at an event: tag the first, the next ones offer it). One tap takes one; the
  // cross puts it away for this capture.
  const { data: user } = useQuery(sessionQuery);
  const { items: ideas } = useIdeas();
  const { items: builds } = useBuilds();
  const offers = user
    ? suggestTags(
        { id: "capture", note: draft, tags, createdBy: user.id, createdAt: Date.now(), dismissedTags: dismissed },
        [...ideas, ...builds],
      )
    : [];
  const leadsWithPill = tags.length > 0 || offers.length > 0;
  return (
    <div className="-mt-1 flex flex-col gap-1.5">
      {/* The quiet "Tag" alone lines its words up with the note's; a tag's pill starts at the column's edge. */}
      <div className={cn("flex flex-wrap items-center gap-2", !leadsWithPill && "-ml-2.5")}>
        {tags.map((tag) => (
          <TagChip key={tag} onRemove={() => onChange(withoutTag(tags, tag))}>
            {tag}
          </TagChip>
        ))}
        {offers.map((suggestion) => (
          <TagOffer
            key={suggestion.key}
            suggestion={suggestion}
            onTake={() => onChange(withTag(tags, suggestion.label))}
            onDismiss={() => onDismiss([...dismissed, suggestion.key])}
          />
        ))}
        {!tagging && (
          <TagButton
            onPointerEnter={loadTagField}
            onFocus={loadTagField}
            onClick={() => {
              loadTagField();
              setTagging(true);
            }}
          >
            Tag
          </TagButton>
        )}
      </div>
      {tagging && (
        <CaptureTagField tags={tags} onAdd={(tag) => onChange(withTag(tags, tag))} onClose={() => setTagging(false)} />
      )}
    </div>
  );
}

/** Tags offered before "N more" in capture: the ones used most lately. */
const CAPTURE_TAGS = 5;

function CaptureTagField({
  tags,
  onAdd,
  onClose,
}: {
  tags: string[];
  onAdd: (tag: string) => void;
  onClose: () => void;
}) {
  const { items: ideas } = useIdeas();
  const { items: builds } = useBuilds();
  const field = tagField.use();
  if (!field) return null;
  const TagField = field.default;
  // The few tags used most lately, then "N more": every tag in use filled half the sheet on a phone.
  return (
    <TagField
      uses={recentTagUses([...ideas, ...builds])}
      own={tags}
      onAdd={onAdd}
      onClose={onClose}
      fold={CAPTURE_TAGS}
    />
  );
}
