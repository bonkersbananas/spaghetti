import type { Spool, SpoolResponse, UpdateSpoolRequest } from "@shared/api";
import { gramsFromScale, levelOf } from "@shared/ledger";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { ApiError, api, wasAnswered } from "./api";
import { processPhoto } from "./images";
import { sentId, takeId, unsettled } from "./kept-ids";
import {
  asSpoolLike,
  printerQuery,
  spoolAttemptsQuery,
  spoolsQuery,
  spoolUsageQuery,
  usePrinterSetup,
} from "./pantry-queries";
import { patchSlots, patchSpools, withoutSpool } from "./pantry-slots";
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
  /** The shopping-list thing this spool is for: the same request links it ("In the pantry"). */
  shoppingItemId?: string,
  /** The AMS slot it is loaded into: the same request sets it (the caller's loadSlot sends nothing more). */
  slot?: string | null,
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
          ...(shoppingItemId && { shoppingItemId }),
          ...(slot && { slot }),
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
    } catch (error) {
      patchSpools(queryClient, (spools) => spools.filter((s) => s.id !== spool.id));
      if (keptPhoto) settleSpoolPhoto(keptPhoto);
      couldnt(error, "Couldn't add that spool", "Check the connection and add it again.");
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
  } catch (error) {
    restoreWeight(queryClient, spool);
    couldnt(error, "Couldn't save the weight", "It's back the way it was.");
  }
}

/** The newest weighing made here of each spool: an older one still on its way isn't kept if it fails. */
const latestWeighing = new Map<string, string>();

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
  const taken = takeId(what);
  let id = taken.id;
  // An earlier weighing that no answer settled is history from here on, whether it landed or not: the same weight after
  // this one is a new weighing, and under the old id the server would leave the spool at this one's.
  for (const earlier of unsettled(`weighing:${spool.id}:`)) sentId(earlier.id, true);
  latestWeighing.set(spool.id, id);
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
    const send = () =>
      api<SpoolResponse>(`/spools/${spool.id}/weighings`, {
        method: "POST",
        json: { id, ...weighing },
        keepalive: true,
      });
    let { spool: stored } = await send();
    // It had landed, and the spool holds something else since (the other person weighed it, a print used some): this is
    // what it holds now, a new weighing.
    if (
      taken.before &&
      Math.round(stored.gramsLeft ?? -1) !== Math.round(left) &&
      latestWeighing.get(spool.id) === id
    ) {
      sentId(id, true);
      id = takeId(what).id;
      latestWeighing.set(spool.id, id);
      ({ spool: stored } = await send());
    }
    sentId(id, true);
    replaceSpool(queryClient, stored);
    void queryClient.invalidateQueries({ queryKey: ["spools", spool.id, "usage"] });
  } catch (error) {
    const newest = latestWeighing.get(spool.id) === id;
    sentId(id, wasAnswered(error) || !newest);
    // Weighed again since: the grams from before this one aren't what it goes back to. The server says what it holds.
    if (newest) restoreWeight(queryClient, spool);
    else void queryClient.invalidateQueries({ queryKey: ["spools"] });
    couldnt(error, "Couldn't save the weighing", "It's back the way it was.");
    return;
  }
  toast.undo(`Weighed: about ${left}\u00A0g`, {
    description: [spool.colorName, spool.material].filter(Boolean).join(" "),
    onUndo: async () => {
      restoreWeight(queryClient, spool);
      try {
        const { spool: stored } = await api<SpoolResponse>(`/spools/${spool.id}/weighings/${id}`, { method: "DELETE" });
        replaceSpool(queryClient, stored);
        void queryClient.invalidateQueries({ queryKey: ["spools", spool.id, "usage"] });
      } catch (error) {
        couldnt(error, "Couldn't undo the weighing", "Try again in a moment.");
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
    couldnt(error, "Couldn't save the photo", error instanceof Error ? error.message : undefined);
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
    couldnt(error, "Couldn't take that spool out", "It's back in the pantry.");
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
      } catch (error) {
        couldnt(error, "Couldn't bring the spool back", "Try again in a moment.");
      }
      void queryClient.invalidateQueries({ queryKey: printerQuery.queryKey });
    },
  });
}
