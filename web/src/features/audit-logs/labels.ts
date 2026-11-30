// Pure human-readable mappings for the audit log table. Frontend-only: the
// API keeps returning raw ids and codes; this module turns them into names
// using lookup maps the page builds. Dependency-free on purpose: covered
// by a node probe (no web test runner).

const UUID_RE =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

export function isUuidLike(value: string): boolean {
  return UUID_RE.test(value.trim());
}

/** First 8 chars for ids that cannot be resolved to a name. */
export function shortId(id: string): string {
  const t = id.trim();
  return t.length > 8 ? t.slice(0, 8) : t;
}

function prettify(code: string): string {
  const words = code.trim().replace(/[._-]+/g, " ").replace(/\s+/g, " ");
  return words === "" ? "" : words.charAt(0).toUpperCase() + words.slice(1);
}

export const ACTION_LABELS: Record<string, string> = {
  login: "Login",
  login_failed: "Login failed",
  logout: "Logout",
  agent_enroll: "Agent enrolled",
  agent_revoke: "Agent revoked",
  policy_change: "Policy changed",
  job_start: "Job started",
  job_cancel: "Job cancelled",
  job_retry: "Job retried",
  restore_approve: "Restore approved",
  restore_start: "Restore started",
  storage_change: "Storage changed",
  secret_change: "Secret changed",
  retention_run: "Retention run",
  user_change: "User changed",
  role_change: "Role changed",
  oidc_change: "OIDC provider changed",
  oidc_link_change: "OIDC link changed",
  notification_send: "Notification sent",
  db_credential_issue: "DB credential issued",
  direct_upload_credential_issue: "Upload credential issued",
  key_issue: "Encryption key issued",
};

export function actionLabel(action: string): string {
  return ACTION_LABELS[action] ?? prettify(action);
}

export const OUTCOME_LABELS: Record<string, string> = {
  ok: "Success",
  success: "Success",
  denied: "Denied",
  error: "Error",
  failure: "Error",
};

export function outcomeLabel(outcome: string): string {
  return OUTCOME_LABELS[outcome] ?? prettify(outcome);
}

export function isOkOutcome(outcome: string): boolean {
  return outcome === "ok" || outcome === "success";
}

export const TARGET_TYPE_LABELS: Record<string, string> = {
  user: "User",
  session: "Session",
  oidc_provider: "OIDC provider",
  identity: "Identity",
  secret: "Secret",
  agent: "Agent",
  policy: "Policy",
  job: "Job",
  schedule: "Schedule",
  snapshot: "Snapshot",
};

export function targetTypeLabel(targetType: string): string {
  return TARGET_TYPE_LABELS[targetType] ?? prettify(targetType);
}

export interface NameLookups {
  userNameOf: (id: string) => string | undefined;
  agentNameOf: (id: string) => string | undefined;
  providerNameOf: (id: string) => string | undefined;
}

/**
 * Leading `actor:<label>` carried in detail when the actor has no UUID
 * (usernames, "anonymous"). Returns the raw label or undefined.
 */
export function actorLabelFromDetail(detail: string | undefined): string | undefined {
  if (detail === undefined) return undefined;
  const m = /^actor:(\S+)/.exec(detail.trim());
  const label = m?.[1];
  return label === undefined || label === "" ? undefined : label;
}

/** `agent:<uuid>` carried in agent-actor detail lines. */
export function agentIdFromDetail(detail: string | undefined): string | undefined {
  if (detail === undefined) return undefined;
  const m = /\bagent:([0-9a-fA-F-]{8,})/.exec(detail);
  const id = m?.[1];
  return id === undefined || id === "" ? undefined : id;
}

export interface ActorInput {
  actor_id?: string | undefined;
  actor_type: string;
  detail?: string | undefined;
}

/** Resolved actor text plus whether it is still an id (mono rendering). */
export function actorText(
  e: ActorInput,
  lookups: NameLookups,
): { text: string; mono: boolean; title: string } {
  const rawId = (e.actor_id ?? "").trim();
  const title = [e.actor_type, rawId].filter((s) => s !== "").join(" ");
  if (rawId !== "") {
    const name = lookups.userNameOf(rawId);
    if (name !== undefined) return { text: name, mono: false, title };
    return { text: shortId(rawId), mono: true, title };
  }
  const fromDetail = actorLabelFromDetail(e.detail);
  if (fromDetail !== undefined) {
    return { text: fromDetail === "anonymous" ? "Anonymous" : fromDetail, mono: false, title };
  }
  if (e.actor_type === "agent") {
    const agentId = agentIdFromDetail(e.detail);
    const name = agentId !== undefined ? lookups.agentNameOf(agentId) : undefined;
    return { text: name ?? "Agent", mono: false, title };
  }
  if (e.actor_type === "system") return { text: "System", mono: false, title };
  return { text: "—", mono: false, title };
}

export interface TargetInput {
  target_type?: string | undefined;
  target_id?: string | undefined;
}

/** Resolved "Type name" text; full raw value rides in the title tooltip. */
export function targetText(
  e: TargetInput,
  lookups: NameLookups,
): { text: string; title: string } {
  const type = (e.target_type ?? "").trim();
  const id = (e.target_id ?? "").trim();
  const title = [type, id].filter((s) => s !== "").join(" ");
  if (id === "") {
    return { text: type === "" ? "—" : targetTypeLabel(type), title };
  }
  let name: string | undefined;
  if (type === "user") name = lookups.userNameOf(id);
  else if (type === "oidc_provider") name = lookups.providerNameOf(id);
  else if (type === "agent") name = lookups.agentNameOf(id);
  else if (type === "secret") name = id; // credential refs are already readable
  const shown = name ?? (isUuidLike(id) ? shortId(id) : id);
  const text = type === "" ? shown : `${targetTypeLabel(type)} ${shown}`;
  return { text, title };
}

function resolveUuid(value: string, lookups: NameLookups): string {
  return (
    lookups.userNameOf(value) ?? lookups.agentNameOf(value) ?? lookups.providerNameOf(value) ?? value
  );
}

/**
 * One human line for the detail string: `key:value` tokens keep a readable
 * key with UUID values resolved to names; bare codes get spaces. The raw
 * string stays in the tooltip.
 */
export function humanizeDetail(detail: string | undefined, lookups: NameLookups): string {
  if (detail === undefined || detail.trim() === "") return "—";
  return detail
    .trim()
    .split(/\s+/)
    .map((tok) => {
      const sep = tok.indexOf(":");
      if (sep <= 0) return prettify(tok);
      const key = tok.slice(0, sep);
      const value = tok.slice(sep + 1);
      const shown = isUuidLike(value) ? resolveUuid(value, lookups) : value;
      return `${prettify(key)} ${shown}`;
    })
    .join(" · ");
}

/** Map a typed actor filter to a user id on exact username match, else raw. */
export function resolveActorFilter(
  input: string,
  userIdByName: (name: string) => string | undefined,
): string {
  const trimmed = input.trim();
  if (trimmed === "") return "";
  return userIdByName(trimmed.toLowerCase()) ?? trimmed;
}
