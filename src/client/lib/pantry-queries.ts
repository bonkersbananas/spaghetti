import type { PrinterResponse, Spool, SpoolAttemptsResponse, SpoolsResponse, SpoolUsageResponse } from "@shared/api";
import { DEFAULT_PRINTER } from "@shared/default-printer";
import type { PrinterSetup, SpoolLike } from "@shared/spools";
import { queryOptions, type UseQueryResult, useQuery } from "@tanstack/react-query";
import { api } from "./api";

/**
 * The pantry's and the printer's queries, apart from lib/pantry.ts (which holds the writes, the weighing and the photo
 * upload): the shell and Today read them on every first load, and must not pull the rest in with them.
 */

/** Every spool in the pantry. */
export const spoolsQuery = queryOptions({
  queryKey: ["spools"] as const,
  queryFn: async () => (await api<SpoolsResponse>("/spools")).spools,
  staleTime: 60_000,
});

/** How the printer is set up, and what is loaded where. */
export const printerQuery = queryOptions({
  queryKey: ["printer"] as const,
  queryFn: async () => api<PrinterResponse>("/printer"),
  staleTime: 60_000,
});

/**
 * Whether a screen still waits for a query's first answer. Not once it has failed: without a saved copy the query is
 * pending again at each new try, and the screen would go back to its skeleton every time.
 */
export const waitsFor = ({ isPending, isFetched, failureCount }: UseQueryResult) =>
  isPending && !isFetched && !failureCount;

export function spoolAttemptsQuery(spoolId: string) {
  return queryOptions({
    queryKey: ["spools", spoolId, "attempts"] as const,
    queryFn: async () => (await api<SpoolAttemptsResponse>(`/spools/${spoolId}/attempts`)).attempts,
  });
}

/** What used a spool and its weighings: the history on its page. */
export function spoolUsageQuery(spoolId: string) {
  return queryOptions({
    queryKey: ["spools", spoolId, "usage"] as const,
    queryFn: async () => api<SpoolUsageResponse>(`/spools/${spoolId}/usage`),
  });
}

/** The printer's setup, or the Combo's until it has loaded: hints never wait for it. */
export function usePrinterSetup(): PrinterSetup {
  return useQuery(printerQuery).data?.setup ?? DEFAULT_PRINTER;
}

/** Spools as matching and hints need them. */
export const asSpoolLike = (spool: Spool): SpoolLike => spool;
