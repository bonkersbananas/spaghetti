import type { ItemStage } from "@shared/api";
import type { Outcome } from "@shared/attempts";
import { captureNote, captureTitle, MAX_CAPTURE_PHOTOS } from "@shared/capture";
import { addedFits, MAX_NOTE, withAdded } from "@shared/item-words";
import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "@/components/ui/Toast";
import { isOnline } from "./connection";
import { couldnt } from "./couldnt";
import { openStore } from "./idb";
import type { ProcessedPhoto } from "./images";
import { cachedItem, type ItemView, ideasQuery, saveItemChanges } from "./items";
import { type OutboxEntry, outbox } from "./outbox";
import { setPreview } from "./previews";
import { sessionQuery } from "./queries";
import { canEdit } from "./read-only";
import { isSlicerFile, takeSlicerDrop } from "./slicer-drop";

/** The attempt writes load when a capture is sent, not with the shell: only a send to an attempt needs them. */
const attemptSaves = () => import("./attempt-saves");

/** A photo in the capture sheet, resized in the background while you type. */
export interface DraftPhoto {
  id: string;
  file: Blob;
  processed?: ProcessedPhoto;
}

/** What was picked for one print in the capture sheet and not yet saved to it. */
export interface PrintDraft {
  attemptId: string;
  outcome: Outcome | null;
  failureTags: string[];
}

interface CaptureContextValue {
  open: boolean;
  setOpen: (open: boolean) => void;
  /** The unsaved note, kept when the sheet closes (and across reloads) so nothing is lost. */
  draft: string;
  setDraft: (draft: string) => void;
  /** Tags picked for the new idea (decision 0100): optional, kept with the draft until it is saved. */
  draftTags: string[];
  setDraftTags: (tags: string[]) => void;
  /** The answer picked for a print while finishing it from the sheet: kept with the draft until it is finished. */
  printDraft: PrintDraft | null;
  setPrintDraft: (draft: PrintDraft | null) => void;
  photos: DraftPhoto[];
  addFiles: (files: Iterable<File>) => void;
  removePhoto: (id: string) => void;
  /**
   * A print the sheet was opened for ("Snap this print" on Today's cards): the sheet starts on "This print" with it
   * aimed, and forgets it when it closes. Null otherwise, and then the sheet opens on "New idea".
   */
  aim: PrintAim | null;
  /** Opens the sheet aimed at a print, with its photos already in when the camera came first. */
  snapPrint: (aim: PrintAim, files?: Iterable<File>) => void;
  /** Opens the sheet with photos or text already in it (paste, drop). */
  openWith: (input: { files?: Iterable<File>; text?: string }) => void;
  /** Saves the capture to the outbox and closes the sheet at once, with the suggested tags dismissed in it. Returns the new id. */
  save: (dismissedTags?: string[]) => string | null;
  /** Adds the capture to an item or an attempt. Returns false when there was nothing to add. */
  saveTo: (target: Exclude<CaptureTarget, { kind: "idea" }>, sheet: SheetTarget) => boolean;
  /**
   * Saves something shared into Spaghetti (the share target, the bookmarklet) as an idea, at once, and opens the
   * "Captured" sheet on it. Returns the idea's id, or null when there was nothing to save.
   */
  shareIn: (input: SharedInput) => string | null;
  /** The idea the "Captured" sheet shows, while it is open. */
  shared: string | null;
  closeShared: () => void;
  /**
   * The last capture could neither be kept on this device nor sent: it is back in the sheet, which says why, and this is
   * where it was going. Null once the sheet is empty again.
   */
  returned: SheetTarget | null;
  /** The idea saved last in this visit, so the inbox can welcome it. */
  landed: string | null;
  /** The idea or build on screen: captures go there while it shows. */
  pageItem: PageItem | null;
  setPageItem: (item: PageItem | null) => void;
}

/** What arrived through the share target or the bookmarklet. */
export interface SharedInput {
  /** The idea's id; left out, one is made. */
  id?: string;
  title?: string | null;
  text?: string | null;
  url?: string | null;
  files?: Iterable<File>;
}

/** Where the sheet's capture goes, with the names it shows. */
export type SheetTarget =
  | { kind: "idea" }
  | { kind: "item"; itemId: string; name: string; isBuild: boolean }
  | { kind: "attempt"; itemId: string; attemptId: string; name: string; number: number };

/** A print on the bed, as the capture sheet needs it. */
export interface PrintAim {
  itemId: string;
  attemptId: string;
  /** The build's name, for the sheet to say which print it is. */
  name: string;
  number: number;
}

/** What the capture sheet needs to know about the idea or build on screen. */
export interface PageItem {
  id: string;
  title: string | null;
  stage: ItemStage;
  /** Its attempt still printing, if any. */
  printing?: { attemptId: string; number: number };
}

const CaptureContext = createContext<CaptureContextValue | null>(null);
const DRAFT_KEY = "spaghetti:capture-draft";
/** The capture sheet's photos, kept on the device (their own database) until the capture is saved. */
const keptPhotos = openStore<DraftPhoto>("spaghetti-capture", "photos", "id");
const FIRST_KEY = "spaghetti:first-idea";

const TAGS_KEY = "spaghetti:capture-tags";

/**
 * The ideas captured on this device since the app opened: Ideas shows them whatever tag filter is on (decision 0100),
 * so a fresh capture never lands out of sight under a remembered "Only 40C3".
 */
export const capturedHere = new Set<string>();

function storedTags(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(TAGS_KEY) ?? "[]");
    return Array.isArray(kept) ? kept.filter((tag): tag is string => typeof tag === "string") : [];
  } catch {
    return [];
  }
}

function storedDraft(): string {
  try {
    return localStorage.getItem(DRAFT_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Only images; a browser may hand us other files from a drop. */
export function imageFiles(files: Iterable<File>): File[] {
  return Array.from(files).filter(
    (file) => file.type.startsWith("image/") || /\.(hei[cf]|jpe?g|png|webp)$/i.test(file.name),
  );
}

/**
 * Photos picked for something not saved yet (a capture, an attempt): shown
 * at once from the device and resized in the background while you type.
 */
export interface PhotoStore {
  put: (photo: DraftPhoto) => Promise<void>;
  delete: (id: string) => Promise<void>;
  all: () => Promise<DraftPhoto[]>;
  clear: () => Promise<void>;
}

export function useDraftPhotos({
  keep = false,
  store,
  restore = true,
}: {
  keep?: boolean;
  /** Where they are kept when not the capture sheet's own (the attempt sheet's, lib/attempt-draft). */
  store?: PhotoStore;
  /** Whether photos kept by an earlier visit come back (an attempt's only while its sheet is open and its draft is fresh). */
  restore?: boolean;
} = {}) {
  const kept = store ?? keptPhotos;
  const [photos, setPhotos] = useState<DraftPhoto[]>([]);
  const photosRef = useRef(photos);
  photosRef.current = photos;

  // Each clear() starts a new round: a restore that was asked before it must not put its photos back.
  const round = useRef(0);
  const addAgain = useRef<(files: Iterable<File>, trusted?: boolean) => Promise<void>>(async () => undefined);
  const resize = useCallback(
    (photo: DraftPhoto) => {
      // The resizer (lib/images.ts) loads here, not with every screen. A chunk that can't load (offline, a new build) is
      // no unreadable photo: it stays in the draft and in the kept copy as it is, and the outbox resizes it when it is
      // saved (and parks if the chunk is still missing). The next photo tries the import again.
      import("./images").then(
        (images) =>
          images.processPhoto(photo.file).then(
            (processed) => {
              setPreview(photo.id, processed.thumb, processed.large);
              setPhotos((current) => current.map((p) => (p.id === photo.id ? { ...p, processed } : p)));
            },
            (error) => {
              setPhotos((current) => current.filter((p) => p.id !== photo.id));
              if (keep) void kept.delete(photo.id).catch(() => undefined);
              // Never gone without a word, and one tap from another try with the same file.
              toast.action(
                "Couldn't open that photo",
                {
                  label: "Try again",
                  // The same file, as it was named: one that came with no type (HEIC) still gets its try.
                  onClick: () =>
                    void addAgain.current(
                      [
                        new File([photo.file], photo.file instanceof File ? photo.file.name : "photo", {
                          type: photo.file.type,
                        }),
                      ],
                      true,
                    ),
                },
                error instanceof Error && error.name === "UnreadablePhotoError" ? error.message : "Try another one.",
              );
            },
          ),
        () => undefined,
      );
    },
    [keep, kept],
  );

  const addFiles = useCallback(
    async (files: Iterable<File>, trusted = false) => {
      const added = (trusted ? Array.from(files) : imageFiles(files)).map((file) => ({
        id: crypto.randomUUID(),
        file,
      }));
      if (!added.length) return;
      for (const photo of added) setPreview(photo.id, photo.file, photo.file);
      setPhotos((current) => [...current, ...added]);
      // Kept on the device until saved: a page that is killed in the background (a phone, an app switch) brings them
      // back. Resizing (a 48 MP decode that can kill the page) starts only once they are safely kept.
      if (keep) await Promise.all(added.map((photo) => kept.put(photo).catch(() => undefined)));
      for (const photo of added) resize(photo);
    },
    [keep, resize, kept],
  );

  addAgain.current = addFiles;

  // Photos kept by an earlier visit (the page was closed or killed before they were saved).
  useEffect(() => {
    if (!keep || !restore) return;
    let gone = false;
    const asked = round.current;
    kept
      .all()
      .then((found) => {
        if (asked !== round.current) return;
        const known = new Set(photosRef.current.map((photo) => photo.id));
        const back = found.filter((photo) => !known.has(photo.id));
        if (gone || !back.length) return;
        for (const photo of back) setPreview(photo.id, photo.file, photo.file);
        setPhotos((current) => [...back, ...current]);
        for (const photo of back) resize(photo);
      })
      .catch(() => undefined);
    return () => {
      gone = true;
    };
  }, [keep, restore, resize, kept]);

  const removePhoto = useCallback(
    (id: string) => {
      setPhotos((current) => current.filter((photo) => photo.id !== id));
      if (keep) void kept.delete(id).catch(() => undefined);
    },
    [keep, kept],
  );

  const clear = useCallback(() => {
    round.current++;
    setPhotos([]);
    if (keep) void kept.clear().catch(() => undefined);
  }, [keep, kept]);
  return { photos, photosRef, addFiles, removePhoto, clear };
}

/** Where a capture goes: a new idea, the item on screen, or the print running now. */
export type CaptureTarget =
  | { kind: "idea" }
  | { kind: "item"; itemId: string }
  | { kind: "attempt"; itemId: string; attemptId: string; outcome?: Outcome | null; failureTags?: string[] };

/** Holds the capture sheet's state, so any screen can open it. */
export function CaptureProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [draft, setDraftState] = useState(storedDraft);
  const [draftTags, setDraftTagsState] = useState(storedTags);
  const setDraftTags = useCallback((tags: string[]) => {
    setDraftTagsState(tags);
    try {
      if (tags.length) localStorage.setItem(TAGS_KEY, JSON.stringify(tags));
      else localStorage.removeItem(TAGS_KEY);
    } catch {}
  }, []);
  const [printDraft, setPrintDraft] = useState<PrintDraft | null>(null);
  const { photos, photosRef, addFiles, removePhoto, clear: clearPhotos } = useDraftPhotos({ keep: true });
  // The idea or build on screen, which captures go to while it shows.
  const [pageItem, setPageItem] = useState<PageItem | null>(null);
  const [aim, setAim] = useState<PrintAim | null>(null);
  const [landed, setLanded] = useState<string | null>(null);
  const [shared, setShared] = useState<string | null>(null);
  // The welcome animation plays once, on the inbox the capture lands in.
  useEffect(() => {
    if (!landed) return;
    const timer = setTimeout(() => setLanded(null), 1500);
    return () => clearTimeout(timer);
  }, [landed]);
  // The aim is for one opening of the sheet: the + button after it starts on "New idea" again.
  useEffect(() => {
    if (!open) setAim(null);
  }, [open]);
  const setDraft = useCallback((value: string) => {
    setDraftState(value);
    try {
      if (value) localStorage.setItem(DRAFT_KEY, value);
      else localStorage.removeItem(DRAFT_KEY);
    } catch {
      // Private mode: the draft lives in memory only.
    }
  }, []);

  const openWith = useCallback(
    ({ files, text }: { files?: Iterable<File>; text?: string }) => {
      if (files) addFiles(files);
      if (text) {
        setDraftState((current) => {
          const next = current.trim() ? `${current.trimEnd()}\n${text}` : text;
          try {
            localStorage.setItem(DRAFT_KEY, next);
          } catch {}
          return next;
        });
      }
      setOpen(true);
    },
    [addFiles],
  );

  const snapPrint = useCallback(
    (target: PrintAim, files?: Iterable<File>) => {
      setAim(target);
      if (files) addFiles(files);
      setOpen(true);
    },
    [addFiles],
  );

  const [returned, setReturned] = useState<SheetTarget | null>(null);
  useEffect(() => {
    if (!draft.trim() && !photos.length && !printDraft) setReturned(null);
  }, [draft, photos, printDraft]);
  /** Puts a capture that could be neither kept nor sent back in the sheet, as it was. */
  const putBack = useCallback(
    (target: SheetTarget, files: Blob[], text?: string) => {
      toast.dismiss("captured");
      setShared(null);
      if (files.length) void addFiles(files as File[], true);
      setReturned(target);
      openWith({ text });
    },
    [addFiles, openWith],
  );
  /**
   * Queues a capture. On a device that can't keep it (its storage is full) it goes straight to the server; without a
   * signal for that, it leaves the queue and is back in the sheet, before a closed app can lose it.
   */
  const queue = useCallback(
    async (entry: OutboxEntry, files: Blob[], target: SheetTarget, text?: string) => {
      if (await outbox.add(entry)) return;
      const left = await (await import("./capture-return")).unkept(entry, files);
      if (!left) return;
      if (entry.create?.tags) setDraftTags(entry.create.tags);
      putBack(target, left, text);
    },
    [putBack, setDraftTags],
  );

  const save = useCallback(
    (dismissedTags?: string[]) => {
      const note = draft.trim();
      const current = photosRef.current;
      const user = queryClient.getQueryData(sessionQuery.queryKey);
      if ((!note && !current.length) || !user) return null;
      setReturned(null);

      const itemId = crypto.randomUUID();
      // The ideas may not have answered yet (a capture right after opening the app): ask, before this one is sent.
      const nothingQueued = outbox.getSnapshot().entries.length === 0;
      const cachedIdeas = queryClient.getQueryData(ideasQuery.queryKey);
      const firstEver =
        cachedIdeas === undefined
          ? isFirstIdea([], nothingQueued)
            ? queryClient.fetchQuery(ideasQuery).then(
                (ideas) =>
                  isFirstIdea(
                    ideas.filter((idea) => idea.id !== itemId),
                    nothingQueued,
                  ),
                () => false,
              )
            : false
          : isFirstIdea(cachedIdeas, nothingQueued);
      const now = Date.now();
      const entry = {
        itemId,
        create: {
          title: null,
          note,
          createdAt: now,
          createdBy: user.id,
          ...(draftTags.length ? { tags: draftTags } : {}),
          dismissedTags,
        },
        photos: current.map((photo, position) => ({
          id: photo.id,
          position,
          // Still resizing: the outbox finishes the job from the original.
          ...(photo.processed ? { processed: photo.processed } : { file: photo.file }),
        })),
        queuedAt: now,
      };
      void queue(
        entry,
        current.map((photo) => photo.file),
        { kind: "idea" },
        note,
      );
      setDraft("");
      setDraftTags([]);
      clearPhotos();
      setOpen(false);
      capturedHere.add(itemId);
      setLanded(itemId);
      void Promise.resolve(firstEver).then((first) => {
        if (!first) return;
        try {
          localStorage.setItem(FIRST_KEY, "1");
        } catch {}
        toast.delight("First one in the pot", "Every print starts as an idea like this. Add more whenever they come.");
      });
      return itemId;
    },
    [draft, draftTags, queryClient, setDraft, setDraftTags, photosRef, clearPhotos, queue],
  );

  /**
   * Adds the capture to an item or attempt instead of making an idea: its
   * photos join it (uploading in the background), its note is added to the
   * item's notes or the attempt's line, and an outcome finishes the attempt.
   */
  const saveTo = useCallback(
    (target: Exclude<CaptureTarget, { kind: "idea" }>, sheet: SheetTarget) => {
      const note = draft.trim();
      const current = photosRef.current;
      if (!note && !current.length && !(target.kind === "attempt" && target.outcome)) return false;
      const item = cachedItem(queryClient, target.itemId);
      const pendingAttempt =
        target.kind === "attempt" &&
        outbox
          .getSnapshot()
          .entries.flatMap((entry) => entry.attempts ?? [])
          .some((a) => a.id === target.attemptId);
      // Without a connection, a saved print can still be finished (the outbox sends it); other changes to saved things wait.
      const finishQueued = target.kind === "attempt" && !!target.outcome && !isOnline() && !pendingAttempt;
      const needsServer =
        !!note &&
        !isOnline() &&
        !finishQueued &&
        (target.kind === "attempt" ? !pendingAttempt : !outbox.isPending(target.itemId));
      // Refuse before anything is queued, so the draft stays in the sheet.
      if (needsServer && !canEdit()) return false;
      // Words added to a saved note go as its change, which may not grow it past MAX_NOTE (a finish keeps them whole).
      // An empty note counts too: 25,000 pasted characters into a photo-only idea would be refused just the same.
      const attempt =
        target.kind === "attempt"
          ? (item?.attempts.find((a) => a.id === target.attemptId) ??
            outbox
              .getSnapshot()
              .entries.flatMap((entry) => entry.attempts ?? [])
              .find((a) => a.id === target.attemptId))
          : undefined;
      const itemBefore = item?.note.trimEnd() ?? "";
      const attemptBefore = attempt?.note.trim() ?? "";
      if (note && !finishQueued) {
        const fits = target.kind === "item" ? addedFits(itemBefore, note, "\n\n") : addedFits(attemptBefore, note, " ");
        if (!fits) {
          toast.error(
            "Too long to add to that note",
            `It would pass ${MAX_NOTE.toLocaleString("en")} characters. Save it as a new idea instead: that keeps it whole.`,
          );
          return false;
        }
      }
      setReturned(null);
      if (current.length) {
        const entry = {
          itemId: target.itemId,
          photos: current.map((photo) => ({
            id: photo.id,
            ...(target.kind === "attempt" ? { attemptId: target.attemptId } : {}),
            ...(photo.processed ? { processed: photo.processed } : { file: photo.file }),
          })),
          queuedAt: Date.now(),
        };
        void queue(
          entry,
          current.map((photo) => photo.file),
          sheet,
        );
      }
      if (target.kind === "item" && note) {
        void saveItemChanges(queryClient, target.itemId, { note: withAdded(itemBefore, note, "\n\n") }).catch((error) =>
          couldnt(error, "Couldn't add the note", "It's still in the capture sheet's draft."),
        );
      }
      if (target.kind === "attempt") {
        const before = attemptBefore;
        if (finishQueued && target.outcome && attempt) {
          const { itemId } = target;
          const finish = {
            outcome: target.outcome,
            note: note ? withAdded(before, note, " ") : before,
            failureTags: target.failureTags?.length ? target.failureTags : attempt.failureTags,
            successNotes: attempt.successNotes,
          };
          void attemptSaves()
            .then(({ queueFinish }) => queueFinish(itemId, attempt, finish))
            .then((kept) => {
              if (kept) return;
              // No signal (it is why this is queued) and no room: the answer and its words are back in the sheet.
              outbox.dropFinish(itemId, attempt.id);
              setPrintDraft({ attemptId: attempt.id, outcome: finish.outcome, failureTags: finish.failureTags });
              putBack(sheet, [], note);
            })
            .catch((error) => couldnt(error, "Couldn't save that finish", "Open the build and answer it there."));
          setDraft("");
          setDraftTags([]);
          clearPhotos();
          setPrintDraft(null);
          setOpen(false);
          return true;
        }
        const changes = {
          ...(note ? { note: withAdded(before, note, " ") } : {}),
          ...(target.outcome ? { outcome: target.outcome } : {}),
          // What went wrong, picked in the sheet: only with a failure's outcome, and only when something was picked.
          ...(target.outcome && target.outcome !== "success" && target.failureTags?.length
            ? { failureTags: target.failureTags }
            : {}),
        };
        if (Object.keys(changes).length) {
          const { itemId, attemptId } = target;
          void attemptSaves()
            .then(({ saveAttemptChanges }) => saveAttemptChanges(queryClient, itemId, attemptId, changes))
            .catch((error) => couldnt(error, "Couldn't save that to the attempt", "Open the build and try again."));
        }
      }
      setDraft("");
      setDraftTags([]);
      clearPhotos();
      if (target.kind === "attempt") setPrintDraft(null);
      setOpen(false);
      return true;
    },
    // Tags are for a new idea only (the sheet offers them there): a capture added to something else drops them too.
    [draft, queryClient, setDraft, setDraftTags, photosRef, clearPhotos, queue, putBack],
  );

  const shareIn = useCallback(
    ({ id, title, text, url, files }: SharedInput) => {
      const user = queryClient.getQueryData(sessionQuery.queryKey);
      const note = captureNote(text, url);
      const images = imageFiles(files ?? []).slice(0, MAX_CAPTURE_PHOTOS);
      const name = captureTitle(title, text, url);
      if (!user || (!note && !name && !images.length)) return null;
      const itemId = id ?? crypto.randomUUID();
      const now = Date.now();
      const pending = images.map((file, position) => {
        const photoId = crypto.randomUUID();
        // Shown from the device at once; the outbox resizes the original in the background.
        setPreview(photoId, file, file);
        return { id: photoId, position, file };
      });
      const entry = {
        itemId,
        create: { title: name, note, createdAt: now, createdBy: user.id, titleShared: !!name },
        photos: pending,
        queuedAt: now,
      };
      void queue(entry, images, { kind: "idea" }, [name, note].filter(Boolean).join("\n"));
      capturedHere.add(itemId);
      setLanded(itemId);
      setShared(itemId);
      return itemId;
    },
    [queryClient, queue],
  );
  const closeShared = useCallback(() => setShared(null), []);

  const value = useMemo(
    () => ({
      open,
      setOpen,
      draft,
      setDraft,
      draftTags,
      setDraftTags,
      printDraft,
      setPrintDraft,
      photos,
      addFiles,
      removePhoto,
      aim,
      snapPrint,
      openWith,
      save,
      saveTo,
      shareIn,
      shared,
      closeShared,
      returned,
      landed,
      pageItem,
      setPageItem,
    }),
    [
      open,
      draft,
      setDraft,
      draftTags,
      setDraftTags,
      printDraft,
      photos,
      addFiles,
      removePhoto,
      aim,
      snapPrint,
      openWith,
      save,
      saveTo,
      shareIn,
      shared,
      closeShared,
      returned,
      landed,
      pageItem,
    ],
  );
  return <CaptureContext value={value}>{children}</CaptureContext>;
}

/** The very first idea in the workspace, seen on this device only once. */
function isFirstIdea(ideas: unknown[] | undefined, nothingQueued: boolean): boolean {
  try {
    if (localStorage.getItem(FIRST_KEY)) return false;
  } catch {
    return false;
  }
  return Array.isArray(ideas) && ideas.length === 0 && nothingQueued;
}

export function useCapture(): CaptureContextValue {
  const value = useContext(CaptureContext);
  if (!value) throw new Error("useCapture must be used inside <CaptureProvider>");
  return value;
}

/** An idea's or build's page: while it shows, capturing, pasting and dropping add to it. */
export function useCaptureHere(item: Pick<ItemView, "id" | "title" | "stage" | "attempts">) {
  const { setPageItem } = useCapture();
  const printing = item.attempts.findLast((attempt) => attempt.outcome === null);
  const { id, title, stage } = item;
  const attemptId = printing?.id;
  const number = printing?.number;
  useEffect(() => {
    setPageItem({
      id,
      title,
      stage,
      ...(attemptId && number ? { printing: { attemptId, number } } : {}),
    });
  }, [id, title, stage, attemptId, number, setPageItem]);
  useEffect(() => () => setPageItem(null), [setPageItem]);
}

function isTypingTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName))
  );
}

/**
 * Desktop capture from anywhere: paste an image or a link, or drop photos on
 * the window. Returns whether files are being dragged over the window, for
 * the drop overlay.
 */
export function useGlobalCapture(): boolean {
  const { openWith, open } = useCapture();
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    function onPaste(event: ClipboardEvent) {
      const data = event.clipboardData;
      if (!data) return;
      const files = imageFiles(data.files);
      const inCapture = event.target instanceof HTMLElement && !!event.target.closest("[data-capture]");
      if (files.length) {
        // Images join the capture, even when pasted into its note.
        if (isTypingTarget(event.target) && !inCapture) return;
        event.preventDefault();
        openWith({ files });
        return;
      }
      // Text pasted into a field is that field's business.
      if (isTypingTarget(event.target) || open) return;
      const text = data.getData("text/plain").trim();
      if (!text) return;
      event.preventDefault();
      openWith({ text });
    }

    let depth = 0;
    const hasFiles = (event: DragEvent) => !!event.dataTransfer?.types.includes("Files");
    function onDragEnter(event: DragEvent) {
      if (!hasFiles(event)) return;
      depth += 1;
      setDragging(true);
    }
    function onDragLeave(event: DragEvent) {
      if (!hasFiles(event)) return;
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    }
    function onDragOver(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    }
    function onDrop(event: DragEvent) {
      if (!hasFiles(event)) return;
      event.preventDefault();
      depth = 0;
      setDragging(false);
      const dropped = Array.from(event.dataTransfer?.files ?? []);
      // A slicer file goes to the build or attempt on screen (dropped on an attempt: that one).
      const slicer = dropped.find(isSlicerFile);
      if (slicer) {
        const onAttempt = event.target instanceof Element ? event.target.closest("[data-attempt-id]") : null;
        if (takeSlicerDrop(slicer, onAttempt?.getAttribute("data-attempt-id") ?? null)) return;
        toast.message(
          "Open an idea or a build to add it",
          "Drop .stl and .3mf files on an idea, a build or an attempt.",
        );
        return;
      }
      const files = imageFiles(dropped);
      if (files.length) openWith({ files });
      else toast.message("Only photos can be dropped here", "Drop JPEG, PNG or WebP images to capture them.");
    }

    window.addEventListener("paste", onPaste);
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [openWith, open]);

  return dragging;
}
