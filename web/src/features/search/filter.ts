// Pure client-side matchers for global search. Schedules have no server-side
// text search, so the modal filters the full schedule list locally.
// Dependency-free on purpose: covered by a node probe (no web test runner).

export interface SchedLike {
  id: string;
  policy_id: string;
  kind: string;
  cron_expr?: string | undefined;
  timezone?: string | undefined;
  time_of_day?: string | undefined;
}

/** Case-insensitive substring match against any of the haystacks. */
export function matchesQuery(haystacks: Array<string | undefined>, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (needle === "") return false;
  return haystacks.some((h) => (h ?? "").toLowerCase().includes(needle));
}

/**
 * All schedules matching the query (by policy name, id, kind, cron, time, or
 * timezone), in list order. Callers slice for display and use length as total.
 */
export function filterSchedules<T extends SchedLike>(
  schedules: T[],
  policyNameOf: (policyId: string) => string,
  query: string,
): T[] {
  const needle = query.trim().toLowerCase();
  if (needle === "") return [];
  return schedules.filter((s) =>
    matchesQuery(
      [s.id, policyNameOf(s.policy_id), s.kind, s.cron_expr, s.time_of_day, s.timezone],
      needle,
    ),
  );
}
