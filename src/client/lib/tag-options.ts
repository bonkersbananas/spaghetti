import type { TagsResponse } from "@shared/api";
import { BUILT_IN_TAGS, type TagDefinition, type TagKind } from "@shared/attempts";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api } from "./api";
import { useUnsentWords } from "./unsent-words";

/** Failure tags and success notes people added themselves. */
export const tagsQuery = queryOptions({
  queryKey: ["tags"] as const,
  queryFn: async () => (await api<TagsResponse>("/tags")).tags,
  staleTime: 5 * 60_000,
});

/** Built-in tags first, then people's own, for one kind; with them, words the server hasn't confirmed yet. */
export function useTagOptions(kind: TagKind): TagDefinition[] {
  const { data } = useQuery(tagsQuery);
  const unsent = useUnsentWords();
  return useMemo(() => {
    const builtIn = BUILT_IN_TAGS[kind];
    const waiting = unsent.filter((word) => !data?.some((tag) => tag.kind === word.kind && tag.slug === word.slug));
    const own = [...(data ?? []), ...waiting].filter(
      (tag) => tag.kind === kind && !builtIn.some((b) => b.slug === tag.slug),
    );
    return [...builtIn, ...own.map(({ slug, label }) => ({ slug, label }))];
  }, [data, unsent, kind]);
}
