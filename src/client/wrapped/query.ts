import type { WrappedDocument } from "@shared/wrapped/document";
import { queryOptions } from "@tanstack/react-query";
import { ApiError, api } from "@/lib/api";

/** The year's story, or null while there is none to tell. */
export const wrappedQuery = queryOptions({
  queryKey: ["wrapped", 2026],
  queryFn: async () => {
    try {
      return await api<WrappedDocument>("/wrapped/2026");
    } catch (error) {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    }
  },
  staleTime: 60 * 60 * 1000,
  retry: false,
});
