/**
 * Operator grant resolution.
 *
 * The operator role is read from the verified identity record in the identity
 * database, keyed on the verified principal id. It is never taken from a
 * request header, a query parameter, a cookie payload or a client-side claim.
 *
 * A customer administrator holds `admin` inside their own organization. That
 * membership lives in `neon_auth.member` and is not consulted here, so a
 * customer admin resolves to no operator grant and is denied.
 */

import "server-only";
import { readQuery } from "./pool";
import { isOperatorRole, type OperatorRole } from "./roles";

export interface OperatorIdentityRecord {
  userId: string;
  email?: string;
  name?: string;
  role: OperatorRole;
  emailVerified: boolean;
}

export type OperatorIdentityOutcome =
  | { ok: true; record: OperatorIdentityRecord }
  | { ok: false; code: "not-configured" | "unavailable" | "unknown-principal" | "not-operator" | "banned"; detail: string };

interface IdentityRow {
  id: string;
  email: string | null;
  name: string | null;
  role: string | null;
  banned: boolean | null;
  emailVerified: boolean | null;
}

export async function resolveOperatorIdentity(
  userId: string
): Promise<OperatorIdentityOutcome> {
  const outcome = await readQuery<IdentityRow>(
    "identity",
    `select id, email, name, role, banned, "emailVerified"
       from neon_auth."user"
      where id = $1
      limit 1`,
    [userId]
  );

  if (outcome.notConfigured) {
    return {
      ok: false,
      code: "not-configured",
      detail: "The identity database is not configured for this deployment.",
    };
  }
  if (!outcome.ok) {
    return {
      ok: false,
      code: "unavailable",
      detail: outcome.error ?? "The identity database could not be read.",
    };
  }

  const row = outcome.rows[0];
  if (!row) {
    return {
      ok: false,
      code: "unknown-principal",
      detail: "The verified principal has no identity record.",
    };
  }
  if (row.banned === true) {
    return { ok: false, code: "banned", detail: "This identity is suspended." };
  }
  if (!isOperatorRole(row.role)) {
    return {
      ok: false,
      code: "not-operator",
      detail: "This identity holds no operator role.",
    };
  }

  return {
    ok: true,
    record: {
      userId: row.id,
      email: row.email ?? undefined,
      name: row.name ?? undefined,
      role: row.role,
      emailVerified: row.emailVerified === true,
    },
  };
}
