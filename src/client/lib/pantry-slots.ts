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

export function patchSlots(
  queryClient: QueryClient,
  change: (slots: Record<string, string>) => Record<string, string>,
) {
  queryClient.setQueryData<PrinterResponse>(printerQuery.queryKey, (printer) =>
    printer ? { ...printer, slots: change(printer.slots) } : printer,
  );
  const slots = queryClient.getQueryData<PrinterResponse>(printerQuery.queryKey)?.slots;
  if (!slots) return;
  const bySpool = new Map(Object.entries(slots).map(([slot, id]) => [id, slot]));
  patchSpools(queryClient, (spools) => spools.map((spool) => ({ ...spool, slot: bySpool.get(spool.id) ?? null })));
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
    if (after && !(await after)) throw new SpoolNotAdded();
    const saved = await api<PrinterResponse>(`/printer/slots/${slot}`, { method: "PUT", json: { spoolId } });
    // The answer is the whole AMS as of the server: it replaces ours only if no other slot was changed here since.
    const now = queryClient.getQueryData<PrinterResponse>(printerQuery.queryKey);
    const untouched = !!shown && JSON.stringify(now?.slots) === JSON.stringify(shown);
    queryClient.setQueryData<PrinterResponse>(printerQuery.queryKey, (printer) =>
      printer ? { ...saved, setup: printer.setup, slots: untouched ? saved.slots : printer.slots } : saved,
    );
    patchSlots(queryClient, (slots) => slots);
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
