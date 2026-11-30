import { useMemo, useState } from "react";
import { errorText } from "@/shared/lib/api";
import { formatDateTime } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Input } from "@/shared/ui/input";
import { PageHeader } from "@/shared/ui/page-header";
import { Pagination } from "@/shared/ui/pagination";
import { Select } from "@/shared/ui/select";
import { TableSkeleton } from "@/shared/ui/skeleton";
import { useAgents } from "@/features/agents/hooks";
import { useOidcProviders } from "@/features/settings/hooks";
import { useUsers } from "@/features/users/hooks";
import { useAuditEntries } from "../hooks";
import {
  actionLabel,
  actorText,
  humanizeDetail,
  isOkOutcome,
  outcomeLabel,
  resolveActorFilter,
  targetText,
} from "../labels";
import type { NameLookups } from "../labels";
import { AUDIT_ACTIONS } from "../types";

const PAGE_SIZE = 25;

const OUTCOME_OPTIONS = [
  { value: "ok", label: "Success" },
  { value: "denied", label: "Denied" },
  { value: "error", label: "Error" },
] as const;

export function AuditLogsPage() {
  const [actor, setActor] = useState("");
  const [action, setAction] = useState("");
  const [outcome, setOutcome] = useState("");
  const [offset, setOffset] = useState(0);

  // Name lookups for ids. Each fails soft: on error (e.g. non-admin viewers
  // who may not list users) the table falls back to short ids.
  const users = useUsers({ limit: 200 });
  const agents = useAgents({ limit: 200 });
  const providers = useOidcProviders();
  const lookups: NameLookups = useMemo(() => {
    const userById = new Map(
      (users.data?.items ?? []).map((u) => [u.id, u.display_name !== "" ? u.display_name : u.username] as const),
    );
    const agentById = new Map((agents.data?.items ?? []).map((a) => [a.id, a.hostname] as const));
    const providerById = new Map((providers.data?.items ?? []).map((p) => [p.id, p.name] as const));
    return {
      userNameOf: (id: string) => userById.get(id),
      agentNameOf: (id: string) => agentById.get(id),
      providerNameOf: (id: string) => providerById.get(id),
    };
  }, [users.data, agents.data, providers.data]);
  const userIdByName = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of users.data?.items ?? []) {
      map.set(u.username.toLowerCase(), u.id);
      if (u.display_name !== "") map.set(u.display_name.toLowerCase(), u.id);
    }
    return map;
  }, [users.data]);

  const entries = useAuditEntries({
    actor: (() => {
      const resolved = resolveActorFilter(actor, (name) => userIdByName.get(name));
      return resolved === "" ? undefined : resolved;
    })(),
    action: action === "" ? undefined : action,
    outcome: outcome === "" ? undefined : outcome,
    limit: PAGE_SIZE,
    offset,
  });

  function resetOffset(): void {
    setOffset(0);
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Audit Logs" description="Review administrative and security events." />
      <div className="flex flex-wrap items-center gap-3">
        <Input
          type="search"
          placeholder="Filter by actor…"
          aria-label="Filter by actor"
          title="Username, display name, or id"
          className="max-w-[12rem]"
          value={actor}
          onChange={(e) => {
            setActor(e.target.value);
            resetOffset();
          }}
        />
        <Select
          aria-label="Filter by action"
          className="w-auto"
          value={action}
          onChange={(e) => {
            setAction(e.target.value);
            resetOffset();
          }}
        >
          <option value="">All actions</option>
          {AUDIT_ACTIONS.map((a) => (
            <option key={a} value={a}>
              {actionLabel(a)}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Filter by outcome"
          className="w-auto"
          value={outcome}
          onChange={(e) => {
            setOutcome(e.target.value);
            resetOffset();
          }}
        >
          <option value="">All outcomes</option>
          {OUTCOME_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>Events</CardTitle>
        </CardHeader>
        <CardContent>
          {entries.isLoading ? (
            <TableSkeleton rows={6} cols={5} />
          ) : entries.data === undefined ? (
            <p className="text-sm text-destructive">Could not load audit logs: {errorText(entries.error)}</p>
          ) : entries.data.items.length === 0 ? (
            <p className="text-sm text-gray-500">No events match these filters.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-border text-xs text-gray-500">
                    <th className="py-2 pr-4 font-medium">Time</th>
                    <th className="py-2 pr-4 font-medium">Actor</th>
                    <th className="py-2 pr-4 font-medium">Action</th>
                    <th className="py-2 pr-4 font-medium">Target</th>
                    <th className="py-2 pr-4 font-medium">Outcome</th>
                    <th className="py-2 pr-4 font-medium">Detail</th>
                  </tr>
                </thead>
                <tbody>
                  {entries.data.items.map((e) => {
                    const actor = actorText(e, lookups);
                    const target = targetText(e, lookups);
                    const ok = isOkOutcome(e.outcome);
                    return (
                      <tr key={e.id} className="border-b border-border">
                        <td className="py-2 pr-4 text-xs">{formatDateTime(e.created_at)}</td>
                        <td
                          className={cn("py-2 pr-4 text-xs", actor.mono ? "font-mono" : "font-medium")}
                          title={actor.title}
                        >
                          {actor.text}
                        </td>
                        <td className="py-2 pr-4 text-xs" title={e.action}>
                          {actionLabel(e.action)}
                        </td>
                        <td className="py-2 pr-4 text-xs" title={target.title}>
                          {target.text}
                        </td>
                        <td className="py-2 pr-4">
                          <span
                            className={
                              ok
                                ? "inline-flex items-center rounded-full border border-success/30 bg-success/10 px-2.5 py-0.5 text-xs font-medium text-success"
                                : "inline-flex items-center rounded-full border border-destructive/30 bg-destructive/10 px-2.5 py-0.5 text-xs font-medium text-destructive"
                            }
                          >
                            {outcomeLabel(e.outcome)}
                          </span>
                        </td>
                        <td
                          className="max-w-[15rem] truncate py-2 pr-4 text-xs text-gray-500"
                          title={e.detail ?? ""}
                        >
                          {humanizeDetail(e.detail, lookups)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {entries.data !== undefined && entries.data.total > 0 && (
            <Pagination total={entries.data.total} limit={PAGE_SIZE} offset={offset} onChange={setOffset} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
