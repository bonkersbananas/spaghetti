import type { TagsResponse } from "@shared/api";
import { BUILT_IN_TAGS, type TagDefinition, type TagKind } from "@shared/attempts";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "./api";

/** Failure tags and success notes people added themselves. */
export const tagsQuery = queryOptions({
  queryKey: ["tags"] as const,
  queryFn: async () => (await api<TagsResponse>("/tags")).tags,
  staleTime: 5 * 60_000,
});

/** Built-in tags first, then people's own, for one kind. */
export function useTagOptions(kind: TagKind): TagDefinition[] {
  const { data } = useQuery(tagsQuery);
  return useMemo(() => {
    const builtIn = BUILT_IN_TAGS[kind];
    const own = (data ?? []).filter((tag) => tag.kind === kind && !builtIn.some((b) => b.slug === tag.slug));
    return [...builtIn, ...own.map(({ slug, label }) => ({ slug, label }))];
  }, [data, kind]);
}
