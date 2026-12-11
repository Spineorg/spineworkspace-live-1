import type { ContinuityScope } from "./continuity-assembler";

type VerifiedMemoryActor = { tenantId: string; userId?: string };
type MemoryReadAuthority =
  | { ok: true; tenantId: string; userId?: string; scopes: ContinuityScope[] }
  | { ok: false; status: 400 | 403; error: string };

const MEMORY_SCOPES = new Set<ContinuityScope>(["org", "team", "role", "personal"]);

/** Select memory only from the principal established by service authentication. */
export function resolveMemoryReadAuthority(
  actor: VerifiedMemoryActor | undefined,
  query: { userId?: string; role?: string; scopes?: string },
  mode: "assemble" | "historical" = "assemble"
): MemoryReadAuthority {
  if (!actor?.tenantId) {
    return { ok: false, status: 403, error: "MEMORY_PRINCIPAL_REQUIRED" };
  }
  const userId = actor.userId?.trim() || undefined;
  const requestedUserId = query.userId?.trim() || undefined;
  if (requestedUserId && requestedUserId !== userId) {
    return { ok: false, status: 403, error: "MEMORY_PRINCIPAL_MISMATCH" };
  }

  let scopes: ContinuityScope[];
  if (query.scopes !== undefined) {
    const requestedScopes = query.scopes.split(",").map((scope) => scope.trim());
    if (requestedScopes.some((scope) => !MEMORY_SCOPES.has(scope as ContinuityScope))) {
      return { ok: false, status: 400, error: "INVALID_MEMORY_SCOPES" };
    }
    scopes = [...new Set(requestedScopes)] as ContinuityScope[];
  } else {
    scopes = mode === "historical" ? ["personal"] : userId ? ["org", "personal"] : ["org"];
  }

  // Tenant membership does not establish department/team grants. Historical
  // recall has no separate org-visibility contract, so it remains user-bound.
  if (
    query.role?.trim() ||
    scopes.some((scope) => scope === "role" || scope === "team") ||
    (mode === "historical" && scopes.some((scope) => scope !== "personal"))
  ) {
    return { ok: false, status: 403, error: "MEMORY_SCOPE_UNAVAILABLE" };
  }
  if (scopes.includes("personal") && !userId) {
    return { ok: false, status: 403, error: "MEMORY_PRINCIPAL_REQUIRED" };
  }
  return { ok: true, tenantId: actor.tenantId, userId, scopes };
}
