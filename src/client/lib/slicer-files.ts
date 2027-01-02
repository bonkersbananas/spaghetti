import { type AttemptFile, MAX_MODEL_FILE_BYTES, MAX_SLICER_FILE_BYTES, type Spool } from "@shared/api";
import type { AttemptFilament, AttemptSettings } from "@shared/attempts";
import { cleanFileName, isStlName } from "@shared/slicing/files.ts";
import type { FileKind } from "@shared/slicing/types.ts";
import { filamentFromSpool, matchFilaments } from "@shared/spools";
import { printablePlates, settingsFromFile, slicerName } from "@shared/threemf/prefill.ts";
import type { Plate, ThreeMfResult } from "@shared/threemf/types.ts";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { tooBigForPhone } from "./big-upload";
import { type AttemptView, bringBack, patchCachedItem } from "./items";
import { outbox } from "./outbox";

/** A file read in the browser, before it is on an attempt: a slicer's file, or a model that Spaghetti slices. */
export interface SlicerFileDraft {
  id: string;
  file: File;
  /** What the file says; for a model, what its slice says, once it is sliced (empty until then). */
  result: ThreeMfResult;
  /** The plates worth asking about (the sliced ones, in a .gcode.3mf). */
  plates: Plate[];
  slicer?: string;
  /** "model": an .stl or plain .3mf, kept as it is and sliced in the browser (lib/slicing). */
  kind: FileKind;
  /** A model's plate picture, once its slicing has drawn it. */
  picture?: Blob;
}

/** What only a sliced 3MF, or a project that may be one, has. */
const SLICED_ENTRY = /^Metadata\/(plate_\d+\.gcode|slice_info\.config)$/;

const NOTHING_READ: ThreeMfResult = { kind: "unknown", plates: [], settings: {}, warnings: [] };

/** The same file under its clean name ("marshmellow (1).3mf" → "marshmellow.3mf"): what is queued, shown and uploaded. */
export function withCleanName(file: File): File {
  const name = cleanFileName(file.name);
  return name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
}

/**
 * Reads a dropped or picked file, with no network. A sliced .gcode.3mf is read as before; an .stl or a .3mf with
 * no G-code is a model to slice. Null (with a toast) when it is neither, or a model too large to keep.
 */
export async function readSlicerFile(picked: File): Promise<SlicerFileDraft | null> {
  const file = withCleanName(picked);
  const model = (): SlicerFileDraft | null => {
    if (file.size > MAX_MODEL_FILE_BYTES) {
      toast.error(
        "That model is too large to keep",
        `Spaghetti keeps models up to ${formatBytes(MAX_MODEL_FILE_BYTES)}.`,
      );
      return null;
    }
    return { id: crypto.randomUUID(), file, result: NOTHING_READ, plates: [], kind: "model" };
  };
  if (isStlName(file.name)) return model();
  // A 3MF is a zip; anything else under that name isn't one.
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (head[0] !== 0x50 || head[1] !== 0x4b || head[2] !== 0x03 || head[3] !== 0x04) {
    toast.error("Couldn't read that file", "Spaghetti reads .stl and .3mf files, and sliced .gcode.3mf files.");
    return null;
  }
  // A phone can't hold a file this big twice over to read it (the file, then its unzipped parts): it is kept as it
  // is, and its card says what waits for a laptop. A .gcode.3mf is a slicer file; any other 3MF is a model.
  if (tooBigForPhone(file.size)) {
    if (!/\.gcode\.3mf$/i.test(file.name)) return model();
    return { id: crypto.randomUUID(), file, result: NOTHING_READ, plates: [], kind: "slicer" };
  }
  // A 3MF with no slice in it (no G-code, no slice_info.config: a plain model from anywhere) is a model, which its
  // directory alone says: its bytes, tens of MB, aren't read on this thread (several picked at once were read side by
  // side, beside the slicing).
  const { listZipBlob } = await import("@shared/slicing/zip-stream.ts");
  const listed = await listZipBlob(file).catch(() => null);
  if (listed?.length && !listed.some((entry) => SLICED_ENTRY.test(entry.name))) return model();
  // The reader (and its unzip) loads the first time someone drops a file, not with the app.
  const { readThreeMfFile } = await import("@shared/threemf/read.ts");
  const result = await readThreeMfFile(file);
  // Made to unpack to more than is read (shared/threemf/zip.ts): a sliced file like that is refused, a model is kept.
  if (result.tooMuch && /\.gcode\.3mf$/i.test(file.name)) {
    toast.error("Couldn't read that file", "It holds more than Spaghetti reads from a sliced file.");
    return null;
  }
  // No G-code in it: a model to slice (a Bambu Studio or Orca project, or a plain 3MF from anywhere).
  if (result.kind !== "sliced") return model();
  const plates = printablePlates(result);
  if (!plates.length && !Object.keys(result.settings).length) {
    toast.error("Couldn't read that file", "Spaghetti reads .stl and .3mf files, and sliced .gcode.3mf files.");
    return null;
  }
  return { id: crypto.randomUUID(), file, result, plates, slicer: slicerName(result), kind: "slicer" };
}

export const plateOf = (draft: SlicerFileDraft, index: number | null) =>
  draft.plates.find((plate) => plate.index === index) ?? (draft.plates.length === 1 ? draft.plates[0] : undefined);

/** A plate's picture as a Blob, to keep and to show. */
export function plateThumb(plate: Plate | undefined): Blob | undefined {
  if (!plate?.thumbnail) return undefined;
  return new Blob([plate.thumbnail.bytes as BlobPart], { type: plate.thumbnail.mediaType });
}

/**
 * Links a file's filaments to the pantry: each one that matches a spool (same
 * material, a color people would call the same) becomes that spool, keeping
 * the file's preset. Returns the settings and which filaments found no spool.
 */
export function linkSpools(
  settings: AttemptSettings,
  spools: readonly Spool[],
): {
  settings: AttemptSettings;
  unknown: number[];
} {
  const filaments = settings.filaments ?? [];
  if (!filaments.length) return { settings, unknown: [] };
  const matches = matchFilaments(filaments, spools);
  const unknown: number[] = [];
  const linked: AttemptFilament[] = filaments.map((filament, index) => {
    const spool = matches[index];
    if (!spool) {
      unknown.push(index);
      return filament;
    }
    return filamentFromSpool(spool, { profile: filament.profile });
  });
  return { settings: { ...settings, filaments: linked }, unknown };
}

/** What a file says about one plate, as attempt settings. */
export const fileSettings = (draft: SlicerFileDraft, plate: number | null) =>
  settingsFromFile(draft.result, plateOf(draft, plate)?.index);

/**
 * Keeps the file with an attempt: it goes into the outbox behind the
 * attempt, with what was read from it, and its plate's picture. Files over
 * the cap send only what they said.
 */
export function queueSlicerFile(
  itemId: string,
  attemptId: string,
  draft: SlicerFileDraft,
  plate: number | null,
  prefill: AttemptSettings,
) {
  const model = draft.kind === "model";
  const chosen = plateOf(draft, plate);
  // A model's picture is the one its slicing drew (lib/slicing/jobs.ts), when it has drawn it.
  const thumb = model ? draft.picture : plateThumb(chosen);
  void outbox.add({
    itemId,
    files: [
      {
        id: draft.id,
        attemptId,
        name: draft.file.name,
        size: draft.file.size,
        ...(model || draft.file.size <= MAX_SLICER_FILE_BYTES ? { file: draft.file } : {}),
        ...(thumb ? { thumb } : {}),
        plate: model ? 1 : (chosen?.index ?? 1),
        plateCount: model ? 1 : Math.max(draft.result.plates.length, 1),
        ...(draft.slicer && !model ? { slicer: draft.slicer } : {}),
        prefill: model ? {} : prefill,
        objects: model ? [] : (chosen?.objects ?? []).map((object) => object.name),
        ...(model ? { kind: "model" as const } : {}),
        queuedAt: Date.now(),
      },
    ],
    photos: [],
    queuedAt: Date.now(),
  });
  // What slicing makes (now or later) goes on the attempt once the outbox has brought the model there. The jobs'
  // code comes with the first model, not with the app.
  if (model) void import("./slicing/jobs").then(({ attachSlice }) => attachSlice(draft.id, { itemId, attemptId }));
}

/**
 * Takes the file off an attempt at once, with Undo: one still waiting leaves
 * the outbox, and a saved one (or the saved one a waiting file was going to
 * replace) is removed on the server too.
 */
export function removeSlicerFile(queryClient: QueryClient, itemId: string, attempt: AttemptView) {
  const file = attempt.file;
  if (!file) return;
  const saved: AttemptFile | null = file.pending ? (file.replaces ?? null) : file;
  const queued = outbox.removeFile(attempt.id, itemId, saved?.id);
  patchCachedItem(queryClient, itemId, (item) => ({
    ...item,
    attempts: item.attempts.map((a) => (a.id === attempt.id ? { ...a, file: null } : a)),
  }));
  const deleted =
    saved && !queued
      ? api(`/attempts/${attempt.id}/file`, { method: "DELETE" }).catch(() => undefined)
      : Promise.resolve(undefined);
  toast.undo("Slicer file removed", {
    description: file.name,
    onUndo: async () => {
      if (queued) bringBack(queued);
      if (!saved) return;
      await deleted;
      patchCachedItem(queryClient, itemId, (item) => ({
        ...item,
        attempts: item.attempts.map((a) => (a.id === attempt.id ? { ...a, file: saved } : a)),
      }));
      if (queued) return;
      // Exactly the file it removed: a remove that never landed gives a harmless 404, never another file swapped in.
      await api(`/attempts/${attempt.id}/file/restore?file=${encodeURIComponent(saved.id)}`, {
        method: "POST",
      }).catch((error) => couldnt(error, "Couldn't bring the file back"));
    },
  });
}

/** "4.2 MB", "820 KB". */
export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)}\u00A0MB`;
  return `${Math.max(1, Math.round(bytes / 1024))}\u00A0KB`;
}
