import { useMutation, useQuery } from "@tanstack/react-query";
import type { ID } from "@/shared/types";
import {
  confirmRestore,
  currentActor,
  executeRestore,
  listRestorableSnapshots,
  listRestoreJobs,
  planRestore,
  restoreStatus,
} from "./api";
import type { PlanRequest } from "./types";
import { isActiveRestoreState } from "./types";

export const RESTORE_KEY = ["restore"] as const;

const POLL_MS = 5_000;

export function useRestorableSnapshots() {
  return useQuery({
    queryKey: [...RESTORE_KEY, "snapshots"],
    queryFn: () => listRestorableSnapshots({ limit: 100 }),
  });
}

export function useCurrentActor() {
  return useQuery({ queryKey: [...RESTORE_KEY, "actor"], queryFn: currentActor, staleTime: 60_000 });
}

export function usePlanRestore() {
  return useMutation({ mutationFn: (req: PlanRequest) => planRestore(req) });
}

export function useConfirmRestore() {
  return useMutation({
    mutationFn: ({ planId, actor }: { planId: string; actor: string }) => confirmRestore(planId, actor),
  });
}

export function useExecuteRestore() {
  return useMutation({
    mutationFn: ({ token, actor }: { token: string; actor: string }) => executeRestore(token, actor),
  });
}

export function useRestoreJobs(opts: { limit?: number; offset?: number } = {}) {
  const { limit = 20, offset = 0 } = opts;
  return useQuery({
    queryKey: [...RESTORE_KEY, "jobs", limit, offset],
    queryFn: () => listRestoreJobs({ limit, offset }),
    // Poll only while something is still running; history is static otherwise.
    refetchInterval: (query) => {
      const items = query.state.data?.items ?? [];
      return items.some((j) => isActiveRestoreState(j.state)) ? POLL_MS : false;
    },
  });
}

export function useRestoreStatus(jobId: ID | undefined) {
  return useQuery({
    queryKey: [...RESTORE_KEY, "status", jobId ?? ""],
    queryFn: () => {
      if (jobId === undefined) throw new Error("restore job id is required");
      return restoreStatus(jobId);
    },
    enabled: jobId !== undefined,
    refetchInterval: (query) => {
      const data = query.state.data;
      return data !== undefined && isActiveRestoreState(data.state) ? POLL_MS : false;
    },
  });
}
