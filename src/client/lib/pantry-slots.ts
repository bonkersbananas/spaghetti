import type { PrinterResponse, Spool, UpdatePrinterRequest } from "@shared/api";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "@/components/ui/Toast";
import { couldnt } from "@/lib/couldnt";
import { api } from "./api";
import { printerQuery, spoolsQuery } from "./pantry-queries";

/** The AMS and the printer's setup: what the Printer and Pantry screens need at first draw (the rest of the spool code is lazy or later). */
export function patchSpools(queryClient: QueryClient, change: (spools: Spool[]) => Spool[]) {
  queryClient.setQueryData<Spool[]>(spoolsQuery.queryKey, (spools) => (spools ? change(spools) : spools));
}

export function withoutSpool(slots: Record<string, string>, spoolId: string) {
  return Object.fromEntries(Object.entries(slots).filter(([, id]) => id !== spoolId));
}

/**
 * What is loaded where, as far as this device knows: the AMS if it has arrived, else what the spools say (the spool's
 * page is drawn from them, and may be drawn before the AMS is asked for).
 */
function knownSlots(queryClient: QueryClient): Record<string, string> | undefined {
  const printer = queryClient.getQueryData<PrinterResponse>(printerQuery.queryKey);
  if (printer) return printer.slots;
  const spools = queryClient.getQueryData<Spool[]>(spoolsQuery.queryKey);
  if (!spools) return undefined;
  return Object.fromEntries(spools.flatMap((spool) => (spool.slot ? [[spool.slot, spool.id]] : [])));
}

export function patchSlots(
  queryClient: QueryClient,
  change: (slots: Record<string, string>) => Record<string, string>,
) {
  const before = knownSlots(queryClient);
  if (!before) return;
  const slots = change(before);
  queryClient.setQueryData<PrinterResponse>(printerQuery.queryKey, (printer) =>
    printer ? { ...printer, slots } : printer,
  );
  const bySpool = new Map(Object.entries(slots).map(([slot, id]) => [id, slot]));
  patchSpools(queryClient, (spools) => spools.map((spool) => ({ ...spool, slot: bySpool.get(spool.id) ?? null })));
}

/** Slot writes still on their way to the server, and whether to ask for the AMS and the spools again after the last. */
let writing = 0;
let askAgain = false;

/**
 * A read of the AMS or the spools asked for before a write (the change feed, coming back to the tab) answers with the
 * world as it was before it, and would put that back over the write: one that has something on screen already is called
 * off, and asked again once the writes have settled. One whose first answer is still awaited is let through (called
 * off, its screen would wait for nothing), and asked again too.
 */
function callOffReads(queryClient: QueryClient) {
  for (const { queryKey } of [printerQuery, spoolsQuery]) {
    const state = queryClient.getQueryState<unknown>(queryKey);
    if (state?.data === undefined) askAgain = true;
    else if (state.fetchStatus !== "idle") {
      askAgain = true;
      void queryClient.cancelQueries({ queryKey, exact: true });
    }
  }
}

/** A slot write is over: after the last one, what stays on screen is what the server has. */
function settled(queryClient: QueryClient) {
  writing -= 1;
  // A read asked for while a write was on its way may be from before it too.
  if ([printerQuery, spoolsQuery].some(({ queryKey }) => queryClient.isFetching({ queryKey, exact: true })))
    askAgain = true;
  if (writing || !askAgain) return;
  askAgain = false;
  void queryClient.invalidateQueries({ queryKey: printerQuery.queryKey });
  void queryClient.invalidateQueries({ queryKey: spoolsQuery.queryKey });
}

/** The spool a slot was to take wasn't added: that add has its own toast, and no slot request was sent. */
class SpoolNotAdded extends Error {}

/**
 * Loads a spool into a slot (out of wherever it was), or empties the slot,
 * at once; the server follows, and a failure puts it back.
 */
export async function loadSlot(
  queryClient: QueryClient,
  slot: string,
  spoolId: string | null,
  /**
   * Settles once a spool just added is on the server. Its add request carried the slot (addSpool's `slot`), so no
   * request of its own follows: a reload right after the tap can't lose it.
   */
  addedWith?: Promise<boolean>,
  /** A spool dragged onto a full slot: what the slot held goes to `swap.slot`, the slot the dragged one came from. */
  swap?: { slot: string; spoolId: string },
) {
  const noAms = !queryClient.getQueryData(printerQuery.queryKey);
  writing += 1;
  callOffReads(queryClient);
  const was = knownSlots(queryClient) ?? {};
  const wasIn = spoolId ? Object.entries(was).find(([, id]) => id === spoolId)?.[0] : undefined;
  patchSlots(queryClient, (slots) => {
    const next = spoolId ? withoutSpool(slots, spoolId) : { ...slots };
    if (spoolId) next[slot] = spoolId;
    else delete next[slot];
    if (swap) next[swap.slot] = swap.spoolId;
    return next;
  });
  const shown = knownSlots(queryClient);
  try {
    if (addedWith) {
      if (!(await addedWith)) throw new SpoolNotAdded();
      // The add's answer is the spool, not the AMS: ask for the AMS again, and for the spools (the add had seeded
      // their cache, so a list still on its way from before it would otherwise replace the new spool).
      askAgain = true;
      return;
    }
    const saved = await api<PrinterResponse>(`/printer/slots/${slot}`, {
      method: "PUT",
      json: { spoolId, ...(swap && { displaceTo: swap.slot }) },
    });
    // The answer is the whole AMS as of the server: it replaces ours only if no other slot was changed here since.
    // An AMS that arrived while this was in flight is the world from before it, not another change made here.
    const untouched = noAms || (!!shown && JSON.stringify(knownSlots(queryClient)) === JSON.stringify(shown));
    queryClient.setQueryData<PrinterResponse>(printerQuery.queryKey, (printer) =>
      printer ? { ...saved, setup: printer.setup, slots: untouched ? saved.slots : printer.slots } : saved,
    );
    patchSlots(queryClient, (slots) => slots);
    // Something else moved the slots meanwhile (another write here, or a read from before this one): the server says.
    if (!untouched) askAgain = true;
  } catch (error) {
    // Only this change is undone: the two slots it touched go back, whatever was done to the others meanwhile.
    patchSlots(queryClient, (slots) => {
      const next = { ...slots };
      if (was[slot]) next[slot] = was[slot];
      else delete next[slot];
      if (spoolId && wasIn) next[wasIn] = spoolId;
      return next;
    });
    // The add has said what went wrong already; no slot request was sent.
    if (!(error instanceof SpoolNotAdded)) couldnt(error, "Couldn't change the AMS", "It's back the way it was.");
  } finally {
    settled(queryClient);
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
