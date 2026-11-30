import { useQuery } from "@tanstack/react-query";
import type { ID } from "@/shared/types";
import { listAgents } from "@/features/agents/api";
import { listPolicies, listSchedules } from "@/features/policies/api";
import { cadenceOf } from "@/features/policies/pages/SchedulesPage";
import { filterSchedules } from "./filter";
import type { SearchGroup } from "./types";

export const SEARCH_KEY = ["search"] as const;

/** Results shown per group; totals may be higher (see SearchGroup.total). */
const GROUP_LIMIT = 5;

/** Minimum characters before any search request fires. */
export const MIN_QUERY_LENGTH = 2;

export function useGlobalSearch(query: string): { groups: SearchGroup[]; isSearching: boolean } {
  const q = query.trim();
  const active = q.length >= MIN_QUERY_LENGTH;

  const agents = useQuery({
    queryKey: [...SEARCH_KEY, "agents", q],
    queryFn: () => listAgents({ q, limit: GROUP_LIMIT }),
    enabled: active,
  });
  const policies = useQuery({
    queryKey: [...SEARCH_KEY, "policies", q],
    queryFn: () => listPolicies({ q, limit: GROUP_LIMIT }),
    enabled: active,
  });
  // Schedules have no server-side text search: fetch the (small) full list
  // plus policy names once, then filter locally.
  const schedules = useQuery({
    queryKey: [...SEARCH_KEY, "schedules", "all"],
    queryFn: () => listSchedules(),
    enabled: active,
    staleTime: 30_000,
  });
  const policyNames = useQuery({
    queryKey: [...SEARCH_KEY, "policies", "names"],
    queryFn: () => listPolicies({ limit: 200 }),
    enabled: active,
    staleTime: 30_000,
  });

  const nameOf = (id: ID): string =>
    policyNames.data?.items.find((p) => p.id === id)?.name ?? id;
  const matchedSchedules = active ? filterSchedules(schedules.data?.items ?? [], nameOf, q) : [];

  const groups: SearchGroup[] = [
    {
      key: "agents",
      label: "Agents",
      items: (agents.data?.items ?? []).map((a) => ({
        id: a.id,
        title: a.hostname !== "" ? a.hostname : a.id,
        subtitle: a.ip_address !== undefined && a.ip_address !== "" ? `${a.status} · ${a.ip_address}` : a.status,
        to: `/agents/${a.id}`,
      })),
      total: agents.data?.total ?? 0,
      isLoading: agents.isLoading,
    },
    {
      key: "policies",
      label: "Policies",
      items: (policies.data?.items ?? []).map((p) => ({
        id: p.id,
        title: p.name,
        subtitle: `v${p.current_version} · ${p.enabled ? "enabled" : "disabled"}`,
        to: `/policies/${p.id}`,
      })),
      total: policies.data?.total ?? 0,
      isLoading: policies.isLoading,
    },
    {
      key: "schedules",
      label: "Schedules",
      items: matchedSchedules.slice(0, GROUP_LIMIT).map((s) => ({
        id: s.id,
        title: nameOf(s.policy_id),
        subtitle: `${cadenceOf(s)}${s.paused ? " · paused" : ""}`,
        to: "/schedules",
      })),
      total: matchedSchedules.length,
      isLoading: schedules.isLoading || policyNames.isLoading,
    },
  ];

  return {
    groups: active ? groups : [],
    isSearching: agents.isLoading || policies.isLoading || schedules.isLoading || policyNames.isLoading,
  };
}
