/**
 * Scoped, expiring operator support access.
 *
 * Support access defaults to metadata. Reading customer business content needs
 * a separate, explicit grant that only an operator holding `support:content`
 * can issue, and the grant is bound to one tenant and one expiry.
 *
 * Sessions are durable rows in `platform.operator_support_sessions`. When that
 * relation is absent the console reports support access as not provisioned
 * rather than pretending a grant exists.
 */

import "server-only";
import { readQuery, relationExists } from "./pool";

export type SupportAccessScope = "metadata" | "content";

export interface SupportSession {
  id: string;
  operatorUserId: string;
  operatorRole: string;
  tenantId: string;
  reason: string;
  scope: SupportAccessScope;
  grantedBy: string;
  grantedAt: string;
  expiresAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
}

export type SupportAccessState =
  | { provisioned: false; detail: string; sessions: SupportSession[] }
  | { provisioned: true; sessions: SupportSession[] };

const RELATION = { schema: "platform", table: "operator_support_sessions" } as const;

interface SupportRow {
  id: string;
  operator_user_id: string;
  operator_role: string;
  tenant_id: string;
  reason: string;
  scope: string;
  granted_by: string;
  granted_at: Date | string;
  expires_at: Date | string;
  revoked_at: Date | string | null;
  revoked_by: string | null;
}

function toIso(value: Date | string | null): string | null {
  if (value === null) return null;
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function toSession(row: SupportRow): SupportSession {
  return {
    id: row.id,
    operatorUserId: row.operator_user_id,
    operatorRole: row.operator_role,
    tenantId: row.tenant_id,
    reason: row.reason,
    scope: row.scope === "content" ? "content" : "metadata",
    grantedBy: row.granted_by,
    grantedAt: toIso(row.granted_at) ?? "",
    expiresAt: toIso(row.expires_at) ?? "",
    revokedAt: toIso(row.revoked_at),
    revokedBy: row.revoked_by,
  };
}

export async function isSupportStoreProvisioned(): Promise<boolean> {
  return relationExists("canonical", RELATION.schema, RELATION.table);
}

/** Active (unrevoked, unexpired) support sessions for one operator. */
export async function getSupportAccessState(operatorUserId: string): Promise<SupportAccessState> {
  if (!(await isSupportStoreProvisioned())) {
    return {
      provisioned: false,
      detail:
        "Support access store is not provisioned. Support sessions cannot be opened or verified.",
      sessions: [],
    };
  }
  const outcome = await readQuery<SupportRow>(
    "canonical",
    `select id, operator_user_id, operator_role, tenant_id, reason, scope,
            granted_by, granted_at, expires_at, revoked_at, revoked_by
       from platform.operator_support_sessions
      where operator_user_id = $1
        and revoked_at is null
        and expires_at > now()
      order by granted_at desc
      limit 25`,
    [operatorUserId]
  );
  if (!outcome.ok) {
    return {
      provisioned: false,
      detail: outcome.error ?? "Support sessions could not be read.",
      sessions: [],
    };
  }
  return { provisioned: true, sessions: outcome.rows.map(toSession) };
}

export interface CreateSupportSessionInput {
  operatorUserId: string;
  operatorRole: string;
  tenantId: string;
  reason: string;
  scope: SupportAccessScope;
  grantedBy: string;
  ttlMinutes: number;
  traceId?: string;
}

export type CreateSupportSessionResult =
  | { ok: true; session: SupportSession }
  | { ok: false; code: "not-provisioned" | "invalid" | "failed"; detail: string };

const MAX_TTL_MINUTES = 240;

export async function createSupportSession(
  input: CreateSupportSessionInput
): Promise<CreateSupportSessionResult> {
  if (!(await isSupportStoreProvisioned())) {
    return {
      ok: false,
      code: "not-provisioned",
      detail: "Support access store is not provisioned for this deployment.",
    };
  }
  if (!input.tenantId.trim()) {
    return { ok: false, code: "invalid", detail: "A tenant must be named for support access." };
  }
  if (input.reason.trim().length < 8) {
    return { ok: false, code: "invalid", detail: "A support reason of at least 8 characters is required." };
  }
  if (!Number.isFinite(input.ttlMinutes) || input.ttlMinutes <= 0 || input.ttlMinutes > MAX_TTL_MINUTES) {
    return {
      ok: false,
      code: "invalid",
      detail: `Support access must expire within ${MAX_TTL_MINUTES} minutes.`,
    };
  }

  const outcome = await readQuery<SupportRow>(
    "canonical",
    `insert into platform.operator_support_sessions
       (operator_user_id, operator_role, tenant_id, reason, scope, granted_by, expires_at, trace_id)
     values ($1, $2, $3, $4, $5, $6, now() + ($7 || ' minutes')::interval, $8)
     returning id, operator_user_id, operator_role, tenant_id, reason, scope,
               granted_by, granted_at, expires_at, revoked_at, revoked_by`,
    [
      input.operatorUserId,
      input.operatorRole,
      input.tenantId.trim(),
      input.reason.trim(),
      input.scope,
      input.grantedBy,
      String(Math.floor(input.ttlMinutes)),
      input.traceId ?? null,
    ]
  );

  if (!outcome.ok || !outcome.rows[0]) {
    return {
      ok: false,
      code: "failed",
      detail: outcome.error ?? "The support session could not be recorded.",
    };
  }
  return { ok: true, session: toSession(outcome.rows[0]) };
}

export async function revokeSupportSession(
  sessionId: string,
  revokedBy: string
): Promise<{ ok: boolean; detail?: string }> {
  if (!(await isSupportStoreProvisioned())) {
    return { ok: false, detail: "Support access store is not provisioned for this deployment." };
  }
  const outcome = await readQuery<{ id: string }>(
    "canonical",
    `update platform.operator_support_sessions
        set revoked_at = now(), revoked_by = $2
      where id = $1 and revoked_at is null
      returning id`,
    [sessionId, revokedBy]
  );
  if (!outcome.ok) return { ok: false, detail: outcome.error };
  if (outcome.rows.length === 0) {
    return { ok: false, detail: "No active support session with that id." };
  }
  return { ok: true };
}

/**
 * Whether the operator may read customer business content for a tenant.
 * Metadata is the default; content needs an unexpired content-scoped grant.
 */
export function hasContentAccess(
  state: SupportAccessState,
  tenantId: string
): { allowed: boolean; reason: string } {
  if (!state.provisioned) {
    return { allowed: false, reason: "Support access store is not provisioned." };
  }
  const now = Date.now();
  const grant = state.sessions.find(
    (session) =>
      session.tenantId === tenantId &&
      session.scope === "content" &&
      session.revokedAt === null &&
      Date.parse(session.expiresAt) > now
  );
  return grant
    ? { allowed: true, reason: `Content grant ${grant.id} expires ${grant.expiresAt}.` }
    : { allowed: false, reason: "No active content-scoped support grant for this tenant." };
}
