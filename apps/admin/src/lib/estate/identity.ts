/**
 * Identity inventory adapter.
 *
 * Reads the verified identity database (`neon_auth.*`) for operator-facing
 * counts and the identity list. Only non-secret columns are projected: no
 * session tokens, no password material, no verification secrets.
 */

import "server-only";
import { readQuery, isDatabaseConfigured } from "@spineworkspace/operator-auth/pool";
import { OPERATOR_ROLES } from "@spineworkspace/operator-auth/roles";

export interface IdentityInventory {
  configured: boolean;
  users: number | null;
  sessions: number | null;
  activeSessions: number | null;
  organizations: number | null;
  memberships: number | null;
  operators: number | null;
  error?: string;
}

export interface IdentityRow {
  id: string;
  email: string | null;
  name: string | null;
  role: string | null;
  banned: boolean;
  emailVerified: boolean;
  createdAt: string | null;
}

export async function getIdentityInventory(): Promise<IdentityInventory> {
  if (!isDatabaseConfigured("identity")) {
    return {
      configured: false,
      users: null,
      sessions: null,
      activeSessions: null,
      organizations: null,
      memberships: null,
      operators: null,
      error: "DATABASE_URL is not set.",
    };
  }

  const outcome = await readQuery<{
    users: string;
    sessions: string;
    active_sessions: string;
    organizations: string;
    memberships: string;
    operators: string;
  }>(
    "identity",
    `select
       (select count(*) from neon_auth."user")::text as users,
       (select count(*) from neon_auth.session)::text as sessions,
       (select count(*) from neon_auth.session where "expiresAt" > now())::text as active_sessions,
       (select count(*) from neon_auth.organization)::text as organizations,
       (select count(*) from neon_auth.member)::text as memberships,
       (select count(*) from neon_auth."user" where role = any($1::text[]))::text as operators`,
    [[...OPERATOR_ROLES]]
  );

  if (!outcome.ok) {
    return {
      configured: true,
      users: null,
      sessions: null,
      activeSessions: null,
      organizations: null,
      memberships: null,
      operators: null,
      error: outcome.error,
    };
  }

  const row = outcome.rows[0];
  const toNumber = (value: string | undefined) => {
    const parsed = Number.parseInt(value ?? "", 10);
    return Number.isFinite(parsed) ? parsed : null;
  };

  return {
    configured: true,
    users: toNumber(row?.users),
    sessions: toNumber(row?.sessions),
    activeSessions: toNumber(row?.active_sessions),
    organizations: toNumber(row?.organizations),
    memberships: toNumber(row?.memberships),
    operators: toNumber(row?.operators),
  };
}

export async function listIdentities(limit = 50): Promise<{
  ok: boolean;
  rows: IdentityRow[];
  error?: string;
}> {
  const bounded = Math.min(Math.max(Math.trunc(limit), 1), 200);
  const outcome = await readQuery<{
    id: string;
    email: string | null;
    name: string | null;
    role: string | null;
    banned: boolean | null;
    emailVerified: boolean | null;
    createdAt: Date | string | null;
  }>(
    "identity",
    `select id, email, name, role, banned, "emailVerified", "createdAt"
       from neon_auth."user"
      order by "createdAt" desc
      limit ${bounded}`
  );
  if (!outcome.ok) {
    return { ok: false, rows: [], error: outcome.error };
  }
  return {
    ok: true,
    rows: outcome.rows.map((row) => ({
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      banned: row.banned === true,
      emailVerified: row.emailVerified === true,
      createdAt:
        row.createdAt instanceof Date
          ? row.createdAt.toISOString()
          : row.createdAt
            ? new Date(row.createdAt).toISOString()
            : null,
    })),
  };
}
