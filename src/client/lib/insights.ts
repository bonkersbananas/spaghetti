import type { InsightsResponse } from "@shared/api";
import { queryOptions } from "@tanstack/react-query";
import { api } from "./api";

/** A year in numbers. Kept in the offline copy like the journal: a view of everything, refetched on a visit. */
export function insightsQuery(year: number) {
  // The zone by name, so each date is counted by that day's clock. Its offset at New Year is for a server that doesn't
  // know the name.
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
  const tz = new Date(year, 0, 1).getTimezoneOffset();
  return queryOptions({
    queryKey: ["insights", year, tz, zone] as const,
    queryFn: async () =>
      (await api<InsightsResponse>(`/insights?year=${year}&tz=${tz}&zone=${encodeURIComponent(zone)}`)).insights,
    staleTime: 0,
    gcTime: 7 * 24 * 60 * 60 * 1000,
  });
}
