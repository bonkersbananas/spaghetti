import type { LabelReadResponse, Spool } from "@shared/api";
import { type QueryClient, useQuery } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { featuresQuery } from "./drafts";
import { patchSpool, spoolsQuery } from "./pantry";

/** Whether anything about reading spool labels shows at all: without the Worker's key nothing does. */
export const useLabelReadsEnabled = () => useQuery(featuresQuery).data?.labelReads === true;

/**
 * The same, for a photo picked now: a photo can come in before the features have answered (a quick pick on a slow
 * phone), and that label is still to be read, so wait for the answer rather than take "not yet known" as "no".
 */
export const labelReadsEnabled = (queryClient: QueryClient) =>
  queryClient.fetchQuery(featuresQuery).then(
    (features) => features.labelReads === true,
    () => false,
  );

let polling: ReturnType<typeof setInterval> | undefined;

/**
 * While Claude reads a label the fields fill in: ask again every few seconds until no spool is being read (a read
 * can run for minutes, and the server retries it). One timer at a time; the spool page starts it for a read that
 * began elsewhere or before a reload.
 */
export function pollWhileReading(queryClient: QueryClient) {
  if (polling) return;
  let left = 120;
  polling = setInterval(() => {
    const reading = queryClient
      .getQueryData<Spool[]>(spoolsQuery.queryKey)
      ?.some((s) => s.labelRead?.status === "reading");
    if (!reading || --left <= 0) {
      clearInterval(polling);
      polling = undefined;
      return;
    }
    // A slow answer is waited for, not cancelled by the next tick (or it would never arrive).
    void queryClient.invalidateQueries({ queryKey: spoolsQuery.queryKey }, { cancelRefetch: false });
  }, 2500);
}

/** Reads the label in the spool's photo (already uploaded). The spool shows "Reading the label…" at once. */
export async function requestLabelRead(
  queryClient: QueryClient,
  spoolId: string,
  placeholders: Array<"material" | "netGrams"> = [],
) {
  patchSpool(queryClient, spoolId, (spool) => ({
    ...spool,
    labelRead: { status: "reading", photoId: spool.photo?.id ?? "", spools: [] },
  }));
  pollWhileReading(queryClient);
  try {
    const { spool } = await api<LabelReadResponse>(`/spools/${spoolId}/label-read`, {
      method: "POST",
      json: { placeholders },
    });
    patchSpool(queryClient, spoolId, (current) => ({
      ...spool,
      photo: current.photo ?? spool.photo,
      slot: current.slot,
    }));
  } catch (error) {
    clearLabelRead(queryClient, spoolId);
    couldnt(error, "Couldn't start reading the label", "The spool is saved as it is. Try again from its page.");
  }
}

export const clearLabelRead = (queryClient: QueryClient, spoolId: string) =>
  patchSpool(queryClient, spoolId, (spool) => ({ ...spool, labelRead: null }));

/** "Looks right": what the label filled stays, and its "from the label" marks go. */
export async function confirmLabelRead(queryClient: QueryClient, spoolId: string) {
  patchSpool(queryClient, spoolId, (spool) => ({ ...spool, fromLabel: [] }));
  try {
    await api<LabelReadResponse>(`/spools/${spoolId}/label-read/confirm`, { method: "POST" });
  } catch {
    void queryClient.invalidateQueries({ queryKey: spoolsQuery.queryKey });
  }
}

/** Puts away a list nobody wants, or the line that says the label couldn't be read. */
export async function dismissLabelRead(queryClient: QueryClient, spoolId: string) {
  clearLabelRead(queryClient, spoolId);
  try {
    await api<LabelReadResponse>(`/spools/${spoolId}/label-read`, { method: "DELETE" });
  } catch {
    void queryClient.invalidateQueries({ queryKey: spoolsQuery.queryKey });
  }
}

/** The one tap: the first label fills this spool, each other becomes a spool of its own. */
export async function acceptLabelRead(queryClient: QueryClient, spool: Spool) {
  const count = spool.labelRead?.spools.length ?? 0;
  clearLabelRead(queryClient, spool.id);
  try {
    await api<LabelReadResponse>(`/spools/${spool.id}/label-read/accept`, { method: "POST" });
    void queryClient.invalidateQueries({ queryKey: spoolsQuery.queryKey });
    toast.message(`${count} spools from the label`);
  } catch (error) {
    void queryClient.invalidateQueries({ queryKey: spoolsQuery.queryKey });
    couldnt(error, "Couldn't add those spools", "Try again in a moment.");
  }
}

/** A label photo being uploaded for a new spool: once it is there, Claude reads it; if it never gets there, the reading line goes. */
export async function readUploaded(
  queryClient: QueryClient,
  spoolId: string,
  uploaded: Promise<boolean>,
  placeholders: Array<"material" | "netGrams">,
) {
  // The spool says so while its photo is still on the way.
  patchSpool(queryClient, spoolId, (spool) => ({
    ...spool,
    labelRead: { status: "reading", photoId: "", spools: [] },
  }));
  pollWhileReading(queryClient);
  if (await uploaded) await requestLabelRead(queryClient, spoolId, placeholders);
  else clearLabelRead(queryClient, spoolId);
}
