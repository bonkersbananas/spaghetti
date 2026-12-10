import type { AgentsResponse } from "@shared/agents";
import { queryOptions, useQuery } from "@tanstack/react-query";
import { useCallback } from "react";
import { api } from "./api";

/** Every agent (so "via Claude for Alex" can be said), with tokens only for the signed-in person's own. Apart from lib/agents: the live updates read it on every screen. */
export const agentsQuery = queryOptions({
  queryKey: ["agents"] as const,
  queryFn: async () => (await api<AgentsResponse>("/agents")).agents,
  staleTime: 5 * 60 * 1000,
});

/** Looks up an agent's name for "via …": `via(item.createdVia)`. Undefined for a person's own work (or an agent not known yet). Here, not in lib/agents, so the screens that only say "via" don't load the rest. */
export function useVia(): (agentId: string | null | undefined) => string | undefined {
  const { data } = useQuery(agentsQuery);
  return useCallback((agentId) => (agentId ? data?.find((agent) => agent.id === agentId)?.name : undefined), [data]);
}
