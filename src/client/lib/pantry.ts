import type { PrinterResponse, Spool, SpoolResponse, UpdatePrinterRequest, UpdateSpoolRequest } from "@shared/api";
import { gramsFromScale, levelOf } from "@shared/ledger";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { toast } from "@/components/ui/Toast";
import { ApiError, api, wasAnswered } from "./api";
import { processPhoto } from "./images";
import { keptId, sentId } from "./kept-ids";
import {
  asSpoolLike,
  printerQuery,
  spoolAttemptsQuery,
  spoolsQuery,
  spoolUsageQuery,
  usePrinterSetup,
} from "./pantry-queries";
import { setPreview } from "./previews";
import {
  dropSpoolPhoto,
  keepSpoolPhoto,
  noteSpoolSaved,
  settleSpoolPhoto,
  uploadingHere,
  waitingSpoolPhotos,
} from "./spool-photo-store";

export { asSpoolLike, printerQuery, spoolAttemptsQuery, spoolsQuery, spoolUsageQuery, usePrinterSetup };

export function patchSpools(queryClient: QueryClient, change: (spools: Spool[]) => Spool[]) {
  queryClient.setQueryData<Spool[]>(spoolsQuery.queryKey, (spools) => (spools ? change(spools) : spools));
}

/** Spools still being added, by id: a change to one waits for the add (the server doesn't have it before). */
const adding = new Map<string, Promise<boolean>>();
const afterAdd = async (id: string) => {
  await adding.get(id);
};
/** Spools changed here since they were added: the add's answer mustn't undo those changes. */
const changedSinceAdd = new Set<string>();

export function patchSpool(queryClient: QueryClient, id: string, change: (spool: Spool) => Spool) {
  patchSpools(queryClient, (spools) => spools.map((spool) => (spool.id === id ? change(spool) : spool)));
}

export interface SpoolDraft {
  material: string;
  brand?: string | null;
  colorName?: string | null;
  colorHex?: string | null;
  /** Two or three colours of a co-extruded spool; `colorHex` is then null. */
  colors?: readonly string[] | null;
  line?: string | null;
  finish?: string | null;
  /** The maker's ranges in °C, from a known product. */
  nozzleTempMin?: number | null;
  nozzleTempMax?: number | null;
  bedTempMin?: number | null;
  bedTempMax?: number | null;
  note?: string;
  /** Grams when new; leave out for a spool whose level stays hand-set. */
  netGrams?: number | null;
}

/**
 * Puts a spool in the pantry at once (with its photo, if one was taken) and
 * saves it in the background. Returns the spool, for whoever wants to link
 * it, and a promise that settles once the server has it.
 */
export function addSpool(
  queryClient: QueryClient,
  draft: SpoolDraft,
  createdBy: string,
  photo?: File,
  /** Given the photo's upload, for what follows it (Claude reading its label); the spool shows "Reading the label…" meanwhile. */
  afterPhoto?: (uploaded: Promise<boolean>, spoolId: string) => void,
  /** When the photo is a label to read: the fields the person hadn't set themselves (what a reload replays). */
  readPlaceholders?: Array<"material" | "netGrams">,
): { spool: Spool; saved: Promise<boolean> } {
  const now = Date.now();
  const spool = {
    id: crypto.randomUUID(),
    material: draft.material.trim() || "PLA",
    brand: draft.brand?.trim() || null,
    colorName: draft.colorName?.trim() || null,
    colorHex: draft.colors ? null : (draft.colorHex ?? null),
    colors: draft.colors ? [...draft.colors] : null,
    line: draft.line?.trim() || null,
    finish: draft.finish ?? null,
    nozzleTempMin: draft.nozzleTempMin ?? null,
    nozzleTempMax: draft.nozzleTempMax ?? null,
    bedTempMin: draft.bedTempMin ?? null,
    bedTempMax: draft.bedTempMax ?? null,
    remaining: "full",
    netGrams: draft.netGrams ?? null,
    tareGrams: null,
    gramsLeft: draft.netGrams ?? null,
    gramsApproximate: false,
    weighedAt: null,
    note: draft.note ?? "",
    driedAt: null,
    photo: null,
    slot: null,
    trayUuid: null,
    fromLabel: [],
    labelRead: null,
    createdBy,
    createdAt: now,
    updatedAt: now,
    // Every other field is checked against the type; these start out missing (as null would) and the server's copy
    // fills them in a moment later (kept out of the pantry's first load: lib/label-read.ts has the full defaults).
  } satisfies Omit<Spool, "diameterMm" | "dryTempC" | "dryHours" | "productCode"> as Partial<Spool> as Spool;
  patchSpools(queryClient, (spools) => [spool, ...spools]);
  if (!queryClient.getQueryData(spoolsQuery.queryKey)) queryClient.setQueryData(spoolsQuery.queryKey, [spool]);
  // The picture is on this device until the server has it, whatever happens to the page meanwhile.
  const keptPhoto = photo ? keepSpoolPhoto(spool.id, photo, readPlaceholders ?? null, null) : undefined;
  const saved = (async () => {
    try {
      const { spool: stored } = await api<SpoolResponse>("/spools", {
        method: "POST",
        json: {
          id: spool.id,
          material: spool.material,
          brand: spool.brand,
          colorName: spool.colorName,
          colorHex: spool.colorHex,
          colors: spool.colors,
          line: spool.line,
          finish: spool.finish,
          nozzleTempMin: spool.nozzleTempMin,
          nozzleTempMax: spool.nozzleTempMax,
          bedTempMin: spool.bedTempMin,
          bedTempMax: spool.bedTempMax,
          netGrams: spool.netGrams,
          note: spool.note,
          createdAt: now,
        },
      });
      if (keptPhoto) noteSpoolSaved(keptPhoto, stored.updatedAt);
      // Changes made while it was being added stay (the answer is only the first copy); the server fills in the rest.
      patchSpool(queryClient, spool.id, (current) =>
        changedSinceAdd.has(spool.id)
          ? { ...stored, ...current, updatedAt: stored.updatedAt }
          : { ...stored, photo: current.photo, slot: current.slot },
      );
      if (photo) {
        const uploaded = setSpoolPhoto(queryClient, spool.id, photo, keptPhoto);
        afterPhoto?.(uploaded, spool.id);
      }
      return true;
    } catch {
      patchSpools(queryClient, (spools) => spools.filter((s) => s.id !== spool.id));
      if (keptPhoto) settleSpoolPhoto(keptPhoto);
      toast.error("Couldn't add that spool", "Check the connection and add it again.");
      return false;
    }
  })();
  adding.set(spool.id, saved);
  void saved.finally(() => {
    adding.delete(spool.id);
    changedSinceAdd.delete(spool.id);
  });
  return { spool, saved };
}

/** Saves edits to a spool (autosave): the cache first, then the server. */
export async function saveSpool(queryClient: QueryClient, id: string, changes: UpdateSpoolRequest) {
  patchSpool(queryClient, id, (spool) => ({ ...spool, ...changes, updatedAt: Date.now() }) as Spool);
  if (adding.has(id)) {
    changedSinceAdd.add(id);
    await afterAdd(id);
  }
  const { spool } = await api<SpoolResponse>(`/spools/${id}`, { method: "PATCH", json: changes, keepalive: true });
  patchSpool(queryClient, id, (current) => ({ ...current, updatedAt: spool.updatedAt }));
}

/** What a weighing sets (and the server works out from it): the only part of a spool a weighing's answer or rollback touches. */
const weightFields = (spool: Spool) => ({
  netGrams: spool.netGrams,
  tareGrams: spool.tareGrams,
  gramsLeft: spool.gramsLeft,
  gramsApproximate: spool.gramsApproximate,
  weighedAt: spool.weighedAt,
  remaining: spool.remaining,
});

/** The server's answer to a weighing: its grams. Edits made meanwhile to the spool's other fields stay. */
const replaceSpool = (queryClient: QueryClient, stored: Spool) =>
  patchSpool(queryClient, stored.id, (current) => ({
    ...current,
    ...weightFields(stored),
    updatedAt: stored.updatedAt,
  }));

/** A weighing that didn't go through (or was undone) puts back the grams it had, not the whole spool. */
const restoreWeight = (queryClient: QueryClient, spool: Spool) =>
  patchSpool(queryClient, spool.id, (current) => ({ ...current, ...weightFields(spool) }));

/**
 * Sets what the spool held when new (and optionally the empty spool's weight). Grams left follow at
 * once: the spool had none, so they start at the net weight; otherwise the server's answer settles them.
 */
export async function setSpoolWeight(
  queryClient: QueryClient,
  spool: Spool,
  weight: { netGrams?: number | null; tareGrams?: number | null },
) {
  patchSpool(queryClient, spool.id, (current) => {
    const next = { ...current, ...weight };
    if (weight.netGrams === null) next.gramsLeft = null;
    else if (weight.netGrams !== undefined && current.gramsLeft === null) next.gramsLeft = weight.netGrams;
    return { ...next, remaining: levelOf(next) };
  });
  try {
    if (adding.has(spool.id)) {
      changedSinceAdd.add(spool.id);
      await afterAdd(spool.id);
    }
    const { spool: stored } = await api<SpoolResponse>(`/spools/${spool.id}/weight`, {
      method: "PUT",
      json: weight,
      keepalive: true,
    });
    replaceSpool(queryClient, stored);
    void queryClient.invalidateQueries({ queryKey: ["spools", spool.id, "usage"] });
  } catch {
    restoreWeight(queryClient, spool);
    toast.error("Couldn't save the weight", "It's back the way it was.");
  }
}

/**
 * A weighing: "On the scale: 812 g" (minus the empty spool) or the filament left, as the new baseline.
 * It shows at once; the toast undoes it.
 */
export async function weighSpool(
  queryClient: QueryClient,
  spool: Spool,
  weighing: { onScale?: number; gramsLeft?: number; tareGrams?: number | null },
) {
  // The same weighing sent again after no answer came goes under the same id: the server may have it already.
  const tare = weighing.tareGrams !== undefined ? weighing.tareGrams : spool.tareGrams;
  const left = weighing.gramsLeft ?? gramsFromScale(weighing.onScale ?? 0, tare);
  // By what it comes to: the empty spool's weight, saved by the first send, isn't asked for again.
  const what = `weighing:${spool.id}:${left}`;
  const id = keptId(what);
  const change = (current: Spool, gramsLeft: number | null): Spool => {
    const next = { ...current, gramsLeft, weighedAt: gramsLeft === null ? null : Date.now() };
    return { ...next, remaining: levelOf(next) };
  };
  patchSpool(queryClient, spool.id, (current) => ({
    ...change(current, left),
    ...(weighing.tareGrams !== undefined ? { tareGrams: weighing.tareGrams } : {}),
    gramsApproximate: false,
  }));
  try {
    if (adding.has(spool.id)) {
      changedSinceAdd.add(spool.id);
      await afterAdd(spool.id);
    }
    const { spool: stored } = await api<SpoolResponse>(`/spools/${spool.id}/weighings`, {
      method: "POST",
      json: { id, ...weighing },
      keepalive: true,
    });
    sentId(what, id, true);
    replaceSpool(queryClient, stored);
    void queryClient.invalidateQueries({ queryKey: ["spools", spool.id, "usage"] });
  } catch (error) {
    sentId(what, id, wasAnswered(error));
    restoreWeight(queryClient, spool);
    toast.error("Couldn't save the weighing", "It's back the way it was.");
    return;
  }
  toast.undo(`Weighed: about ${left} g`, {
    description: [spool.colorName, spool.material].filter(Boolean).join(" "),
    onUndo: async () => {
      restoreWeight(queryClient, spool);
      try {
        const { spool: stored } = await api<SpoolResponse>(`/spools/${spool.id}/weighings/${id}`, { method: "DELETE" });
        replaceSpool(queryClient, stored);
        void queryClient.invalidateQueries({ queryKey: ["spools", spool.id, "usage"] });
      } catch {
        toast.error("Couldn't undo the weighing", "Try again in a moment.");
      }
    },
  });
}

/** A new photo of the label: shown from the device at once, then uploaded. It stays on the device until the server has it. */
export async function setSpoolPhoto(
  queryClient: QueryClient,
  spoolId: string,
  file: File,
  /** Its place in the device's waiting photos, when the caller kept it already (a new spool's). */
  kept?: string,
): Promise<boolean> {
  const keptId =
    kept ??
    keepSpoolPhoto(
      spoolId,
      file,
      null,
      queryClient.getQueryData<Spool[]>(spoolsQuery.queryKey)?.find((spool) => spool.id === spoolId)?.photo?.id ?? null,
    );
  let processed: Awaited<ReturnType<typeof processPhoto>>;
  try {
    processed = await processPhoto(file);
  } catch (error) {
    // A picture the browser can't read stays unreadable: not kept for another try.
    dropSpoolPhoto(keptId);
    toast.error("Couldn't save the photo", error instanceof Error ? error.message : undefined);
    return false;
  }
  let before: Spool["photo"] | undefined;
  let shown: string | undefined;
  try {
    const photoId = crypto.randomUUID();
    setPreview(photoId, processed.thumb, processed.large);
    // The picture the server has, to put back if this one doesn't get there: the next one is picked over that.
    before =
      queryClient.getQueryData<Spool[]>(spoolsQuery.queryKey)?.find((spool) => spool.id === spoolId)?.photo ?? null;
    shown = photoId;
    patchSpool(queryClient, spoolId, (spool) => ({
      ...spool,
      photo: { id: photoId, width: processed.width, height: processed.height, color: processed.color },
    }));
    const form = new FormData();
    form.set("width", String(processed.width));
    form.set("height", String(processed.height));
    form.set("color", processed.color);
    form.set("large", processed.large, "large");
    form.set("thumb", processed.thumb, "thumb");
    await api<SpoolResponse>(`/spools/${spoolId}/photo/${photoId}`, { method: "PUT", body: form });
    dropSpoolPhoto(keptId);
    return true;
  } catch (error) {
    // The spool shows the picture the server has again (unless another was picked since): that is what the next pick is over.
    if (before !== undefined)
      patchSpool(queryClient, spoolId, (spool) =>
        spool.photo?.id === shown ? { ...spool, photo: before ?? null } : spool,
      );
    // A refusal won't change by sending it again; anything else is tried again at the next visit to the pantry.
    if (error instanceof ApiError && error.status < 500 && error.status !== 429) dropSpoolPhoto(keptId);
    else settleSpoolPhoto(keptId);
    toast.error("Couldn't save the photo", error instanceof Error ? error.message : undefined);
    return false;
  }
}

/**
 * Sends the photos a closed page left waiting (and reads the labels among them): once per visit to the pantry, with the
 * server's list of spools in hand. A photo whose spool isn't there (its save never landed) waits a day, then goes.
 */
export async function replaySpoolPhotos(queryClient: QueryClient) {
  const all = (await waitingSpoolPhotos()).filter((entry) => !uploadingHere.has(entry.id));
  // The newest picture picked for a spool is the one that goes: the older ones were replaced by it.
  const newest = new Map<string, number>();
  for (const entry of all) newest.set(entry.spoolId, Math.max(newest.get(entry.spoolId) ?? 0, entry.at));
  const waiting = all.filter((entry) => {
    if (entry.at === newest.get(entry.spoolId)) return true;
    dropSpoolPhoto(entry.id);
    return false;
  });
  if (!waiting.length) return;
  const spools = await queryClient.fetchQuery({ ...spoolsQuery, staleTime: 0 });
  for (const entry of waiting) {
    // A day is as long as anything else typed or picked is kept (lib/unsent.ts).
    if (Date.now() - entry.at > 24 * 60 * 60 * 1000) {
      dropSpoolPhoto(entry.id);
      continue;
    }
    const spool = spools.find((one) => one.id === entry.spoolId);
    if (!spool) continue;
    // Another picture is the spool's now (retaken, or set on the other device): an older one doesn't replace it.
    // (An entry the first version kept has no base: nothing says the picture changed, so it is sent, and no label read.)
    if (entry.basePhotoId !== undefined && (spool.photo?.id ?? null) !== entry.basePhotoId) {
      dropSpoolPhoto(entry.id);
      continue;
    }
    uploadingHere.add(entry.id);
    const uploaded = setSpoolPhoto(queryClient, entry.spoolId, entry.file, entry.id);
    // The label is read again only for a spool nobody has edited since it was saved: its fields may be corrected.
    if (entry.read && entry.spoolUpdatedAt !== undefined && spool.updatedAt === entry.spoolUpdatedAt) {
      const read = entry.read;
      void import("@/lib/label-read").then((m) => m.readUploaded(queryClient, entry.spoolId, uploaded, read));
    } else await uploaded;
  }
}

/** The pantry's screens send what a closed page left waiting, once per page. */
let replayed = false;
export function useReplaySpoolPhotos() {
  const queryClient = useQueryClient();
  useEffect(() => {
    if (replayed) return;
    replayed = true;
    void replaySpoolPhotos(queryClient).catch(() => {
      replayed = false;
    });
  }, [queryClient]);
}

/** Takes a spool out of the pantry at once, with Undo. Its slot empties, and fills again with Undo. */
export function deleteSpool(queryClient: QueryClient, spool: Spool) {
  patchSpools(queryClient, (spools) => spools.filter((s) => s.id !== spool.id));
  if (spool.slot) patchSlots(queryClient, (slots) => withoutSpool(slots, spool.id));
  const deleted = api(`/spools/${spool.id}`, { method: "DELETE" }).catch((error) => {
    if (error instanceof ApiError && error.status === 404) return;
    // Back where it was, without undoing what was changed to other spools meanwhile.
    patchSpools(queryClient, (spools) => (spools.some((s) => s.id === spool.id) ? spools : [spool, ...spools]));
    if (spool.slot) {
      const slot = spool.slot;
      patchSlots(queryClient, (slots) => ({ ...slots, [slot]: spool.id }));
    }
    toast.error("Couldn't take that spool out", "It's back in the pantry.");
  });
  toast.undo("Spool taken out", {
    description: [spool.colorName, spool.material].filter(Boolean).join(" "),
    onUndo: async () => {
      await deleted;
      patchSpools(queryClient, (spools) => [spool, ...spools.filter((s) => s.id !== spool.id)]);
      if (spool.slot) {
        const slot = spool.slot;
        patchSlots(queryClient, (slots) => ({ ...slots, [slot]: spool.id }));
      }
      try {
        await api<SpoolResponse>(`/spools/${spool.id}/restore`, { method: "POST" });
      } catch {
        toast.error("Couldn't bring the spool back", "Try again in a moment.");
      }
      void queryClient.invalidateQueries({ queryKey: printerQuery.queryKey });
    },
  });
}

function withoutSpool(slots: Record<string, string>, spoolId: string) {
  return Object.fromEntries(Object.entries(slots).filter(([, id]) => id !== spoolId));
}

function patchSlots(queryClient: QueryClient, change: (slots: Record<string, string>) => Record<string, string>) {
  queryClient.setQueryData<PrinterResponse>(printerQuery.queryKey, (printer) =>
    printer ? { ...printer, slots: change(printer.slots) } : printer,
  );
  const slots = queryClient.getQueryData<PrinterResponse>(printerQuery.queryKey)?.slots;
  if (!slots) return;
  const bySpool = new Map(Object.entries(slots).map(([slot, id]) => [id, slot]));
  patchSpools(queryClient, (spools) => spools.map((spool) => ({ ...spool, slot: bySpool.get(spool.id) ?? null })));
}

/**
 * Loads a spool into a slot (out of wherever it was), or empties the slot,
 * at once; the server follows, and a failure puts it back.
 */
export async function loadSlot(
  queryClient: QueryClient,
  slot: string,
  spoolId: string | null,
  /** Settles once a spool just added is on the server. */
  after?: Promise<boolean>,
) {
  const was = queryClient.getQueryData<PrinterResponse>(printerQuery.queryKey)?.slots ?? {};
  const wasIn = spoolId ? Object.entries(was).find(([, id]) => id === spoolId)?.[0] : undefined;
  patchSlots(queryClient, (slots) => {
    const next = spoolId ? withoutSpool(slots, spoolId) : { ...slots };
    if (spoolId) next[slot] = spoolId;
    else delete next[slot];
    return next;
  });
  const shown = queryClient.getQueryData<PrinterResponse>(printerQuery.queryKey)?.slots;
  try {
    if (after && !(await after)) throw new Error("The spool wasn't saved.");
    const saved = await api<PrinterResponse>(`/printer/slots/${slot}`, { method: "PUT", json: { spoolId } });
    // The answer is the whole AMS as of the server: it replaces ours only if no other slot was changed here since.
    const now = queryClient.getQueryData<PrinterResponse>(printerQuery.queryKey);
    const untouched = !!shown && JSON.stringify(now?.slots) === JSON.stringify(shown);
    queryClient.setQueryData<PrinterResponse>(printerQuery.queryKey, (printer) =>
      printer ? { ...saved, setup: printer.setup, slots: untouched ? saved.slots : printer.slots } : saved,
    );
    patchSlots(queryClient, (slots) => slots);
  } catch {
    // Only this change is undone: the two slots it touched go back, whatever was done to the others meanwhile.
    patchSlots(queryClient, (slots) => {
      const next = { ...slots };
      if (was[slot]) next[slot] = was[slot];
      else delete next[slot];
      if (spoolId && wasIn) next[wasIn] = spoolId;
      return next;
    });
    toast.error("Couldn't change the AMS", "It's back the way it was.");
  }
}

/**
 * Saves the part of the printer's setup that changed (autosave): a nozzle, the
 * plates or the AMS units. Only that part goes to the server, so the other
 * person's edit to another part stays; the answer is the setup as the server has it.
 */
export async function savePrinterSetup(queryClient: QueryClient, changes: UpdatePrinterRequest) {
  queryClient.setQueryData<PrinterResponse>(printerQuery.queryKey, (printer) =>
    printer
      ? {
          ...printer,
          setup: {
            ...printer.setup,
            ...changes,
            nozzles: { ...printer.setup.nozzles, ...changes.nozzles },
            // Null takes the workspace's slicing defaults away (Spaghetti's own again).
            slicing: changes.slicing === undefined ? printer.setup.slicing : (changes.slicing ?? undefined),
          },
        }
      : printer,
  );
  const saved = await api<PrinterResponse>("/printer", { method: "PUT", json: changes, keepalive: true });
  // The server's copy settles what this save sent, unless that part was changed again here since (a newer save is on
  // its way, and its answer settles it): the rest of the cache stays.
  queryClient.setQueryData<PrinterResponse>(printerQuery.queryKey, (printer) => {
    if (!printer) return saved;
    const sameAs = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const setup = { ...printer.setup };
    for (const key of Object.keys(changes) as Array<keyof UpdatePrinterRequest>) {
      if (key === "nozzles") {
        const nozzles = { ...setup.nozzles };
        for (const nozzle of Object.keys(changes.nozzles ?? {}) as Array<"main" | "auxiliary">) {
          if (sameAs(nozzles[nozzle], changes.nozzles?.[nozzle])) nozzles[nozzle] = saved.setup.nozzles[nozzle];
        }
        setup.nozzles = nozzles;
      } else if (sameAs(setup[key as keyof typeof setup], changes[key])) {
        (setup as Record<string, unknown>)[key] = saved.setup[key as keyof typeof setup];
      }
    }
    return { ...printer, setup };
  });
}
