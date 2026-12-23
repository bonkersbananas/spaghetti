import type { InsightsResponse } from "@shared/api";
import { queryOptions } from "@tanstack/react-query";
import { api } from "./api";

/** A year in numbers. Kept in the offline copy like the journal: a view of everything, refetched on a visit. */
export function insightsQuery(year: number) {
  // The zone's offset at New Year, not today's: in summer time a print late on December 31 would move to the next year.
  const tz = new Date(year, 0, 1).getTimezoneOffset();
  return queryOptions({
    queryKey: ["insights", year, tz] as const,
    queryFn: async () => (await api<InsightsResponse>(`/insights?year=${year}&tz=${tz}`)).insights,
    staleTime: 0,
    gcTime: 7 * 24 * 60 * 60 * 1000,
  });
}
