/**
 * Store access tiers — who may touch which half of the Spine store.
 *
 *   operational — open to agents and the external world. Captures, candidates,
 *                 signals, working state and un-promoted memory episodes live
 *                 here (D1 / KV / Vectorize / Durable Objects). Access is by
 *                 scoped, expiring grant, tenant-bound, never anonymous.
 *   fortress    — access protected. Canonical truth, the audit plane and
 *                 promoted memory episodes (Neon). No agent, external caller,
 *                 browser or model touches it directly. Reads go through an
 *                 authorized projection; writes go through the canonical write
 *                 boundary behind an approved promotion. It is append-oriented:
 *                 nothing is deleted, only superseded or revoked.
 *
 * The tier is derived from the resource, never asserted by the caller. Storage
 * does not create truth: `canonical_entity` and `audit_record` are always
 * fortress, working data is always operational, and a memory episode follows
 * its promotion status.
 *
 * Every check fails closed: a missing, empty, unparseable or revoked input is a
 * denial, never an allow.
 */

import type { PromotionScope, PromotionState } from "./promotion";

export const STORE_TIERS = ["operational", "fortress"] as const;
export type StoreTier = (typeof STORE_TIERS)[number];

export type AccessPrincipalKind =
  | "service"
  | "agent"
  | "external"
  | "human"
  | "browser"
  | "model"
  | "unknown";

/**
 * The surface a call arrived through. Host identity is audit metadata only. It
 * never grants or removes access: the principal is always the human or agent
 * on whose behalf the host acts.
 */
export interface AccessHost {
  kind: "host-mcp" | "browser" | "model" | "other";
  id: string;
}

/**
 * `supersede` replaces a record's current version with a new one and keeps the
 * old row. `revoke` withdraws a record. Neither removes data, so neither is a
 * `delete`: an upsert that replaces a row is a `supersede`.
 */
export const STORE_OPERATIONS = ["read", "write", "supersede", "revoke", "delete"] as const;
export type StoreOperation = (typeof STORE_OPERATIONS)[number];

export type StoreResourceKind =
  | "capture"
  | "candidate"
  | "signal"
  | "entity_cache"
  /** Live working data: personal memory, active work context, AI session memories, handoff packages, agent registry. */
  | "working_state"
  | "memory_episode"
  | "canonical_entity"
  | "audit_record";

/** Grant scopes this contract understands. */
export const ACCESS_GRANT_SCOPES = {
  operationalRead: "spine:operational:read",
  /** Covers write, supersede and revoke on operational records. */
  operationalWrite: "spine:operational:write",
  operationalDelete: "spine:operational:delete",
  projectionRead: "spine:projection:read",
  fortressRead: "spine:fortress:read",
  canonicalWrite: "spine:canonical:write",
} as const;

/**
 * Where grants come from. Every grant is a row of `spine_consent_grants`
 * (migration 035) issued by One Auth. A token `exp`, an OAuth scope string or
 * a host header is not a grant; the principal's grant is the row looked up by
 * `grant_id`.
 */
export const GRANT_STORE = "spine_consent_grants" as const;
export const GRANT_ISSUER = "one_auth" as const;

export interface AccessGrant {
  /** `spine_consent_grants.grant_id`. */
  id: string;
  /**
   * The tenant the grant was issued for. `spine_consent_grants` has no
   * `tenant_id` column, so the resolver supplies it from the actor or
   * connection and must never copy it from the request.
   */
  tenantId: string;
  /** `spine_consent_grants.scopes_jsonb`. */
  scopes: readonly string[];
  /** `spine_consent_grants.expires_at`, required. A grant with no expiry is invalid. */
  expiresAt: string;
  /** `spine_consent_grants.revoked_at`. Any non-null value means revoked. */
  revokedAt?: string | null;
  store: typeof GRANT_STORE;
  issuer: typeof GRANT_ISSUER;
}

/** The `spine_consent_grants` columns the access decision reads. */
export interface ConsentGrantRow {
  grant_id: string;
  scopes_jsonb: unknown;
  expires_at: string | Date | null;
  revoked_at: string | Date | null;
}

function toIso(value: string | Date | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const time = value instanceof Date ? value.getTime() : Date.parse(value);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

function isNonBlank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

/**
 * Map a `spine_consent_grants` row to a grant. Returns null, which the access
 * decision reads as `GRANT_REQUIRED`, when the row cannot be trusted: empty
 * ids, scopes that are not a string array, or an expiry that is missing or
 * unparseable.
 */
export function grantFromConsentRow(row: ConsentGrantRow, tenantId: string): AccessGrant | null {
  if (!isNonBlank(row.grant_id) || !isNonBlank(tenantId)) return null;
  if (!Array.isArray(row.scopes_jsonb) || !row.scopes_jsonb.every((s) => typeof s === "string")) return null;
  const expiresAt = toIso(row.expires_at);
  if (expiresAt === null) return null;
  let revokedAt: string | null = null;
  if (row.revoked_at !== null && row.revoked_at !== undefined) {
    // An unparseable revoked_at still means revoked.
    revokedAt = toIso(row.revoked_at) ?? new Date(0).toISOString();
  }
  return {
    id: row.grant_id,
    tenantId,
    scopes: row.scopes_jsonb as string[],
    expiresAt,
    revokedAt,
    store: GRANT_STORE,
    issuer: GRANT_ISSUER,
  };
}

export interface AccessPrincipal {
  kind: AccessPrincipalKind;
  id: string;
  tenantId: string;
  /** Verified server-side. Never taken from the caller's own claim. */
  grant?: AccessGrant | null;
  /** The human an agent is acting for, resolved server-side. */
  onBehalfOf?: string | null;
  /** The host the call arrived through. Audit metadata only. */
  host?: AccessHost | null;
}

export interface StoreAccessTarget {
  tenantId: string;
  resource: StoreResourceKind;
  operation: StoreOperation;
  scope: PromotionScope;
  /** Human scope: the owning user. AI scope: the owning agent. */
  ownerId?: string | null;
  /**
   * `memory_episode` only: when a promotion committed the episode to the
   * fortress. Read from the stored record, never from the caller. Ignored for
   * every other resource.
   */
  promotedAt?: string | null;
}

export type StoreAccessDenialCode =
  | "IDENTITY_REQUIRED"
  | "RESOURCE_UNKNOWN"
  | "OPERATION_UNKNOWN"
  | "TENANT_MISMATCH"
  | "PRINCIPAL_NOT_PERMITTED"
  | "GRANT_REQUIRED"
  | "GRANT_INVALID"
  | "GRANT_EXPIRED"
  | "GRANT_REVOKED"
  | "GRANT_SCOPE_MISMATCH"
  | "SCOPE_NOT_OWNED"
  | "SCOPE_NOT_FORTRESS_ELIGIBLE"
  | "FORTRESS_DIRECT_ACCESS"
  | "FORTRESS_APPEND_ONLY"
  | "EXTERNAL_WRITE_NOT_PERMITTED";

/**
 * How an allowed request reaches the data.
 *   direct          — straight to the store.
 *   projection      — through an authorized projection, never raw rows.
 *   promotion_queue — through the canonical write boundary, behind a promotion.
 */
export type StoreAccessRoute = "direct" | "projection" | "promotion_queue";

export type StoreAccessRedaction = "none" | "policy" | "redacted";

/** What to write to the audit plane for this decision. */
export interface StoreAccessAudit {
  principalKind: AccessPrincipalKind;
  principalId: string;
  onBehalfOf: string | null;
  host: AccessHost | null;
  grantId: string | null;
  tenantId: string;
  resource: StoreResourceKind;
  operation: StoreOperation;
}

export interface StoreAccessDecision {
  allowed: boolean;
  code: StoreAccessDenialCode | null;
  reason: string;
  route: StoreAccessRoute | null;
  redaction: StoreAccessRedaction;
  /** Set on a denied fortress write: where the caller should send it instead. */
  redirect: "operational_candidate" | null;
  /** The tier the resource resolved to; null only when the resource is unknown. */
  tier: StoreTier | null;
  audit: StoreAccessAudit;
}

type Verdict = Omit<StoreAccessDecision, "tier" | "audit">;

function deny(
  code: StoreAccessDenialCode,
  reason: string,
  redirect: Verdict["redirect"] = null
): Verdict {
  return { allowed: false, code, reason, route: null, redaction: "none", redirect };
}

function allow(route: StoreAccessRoute, reason: string, redaction: StoreAccessRedaction = "none"): Verdict {
  return { allowed: true, code: null, reason, route, redaction, redirect: null };
}

/** Principals that reach a store at all. The rest act only through one of these. */
const DIRECT_PRINCIPALS: ReadonlySet<AccessPrincipalKind> = new Set<AccessPrincipalKind>([
  "service",
  "agent",
  "external",
  "human",
]);

/** What an external caller may write into the operational tier: inbound capture only. */
const EXTERNAL_WRITABLE: ReadonlySet<StoreResourceKind> = new Set<StoreResourceKind>([
  "capture",
  "candidate",
  "signal",
  "memory_episode",
]);

const ALWAYS_FORTRESS: ReadonlySet<StoreResourceKind> = new Set<StoreResourceKind>([
  "canonical_entity",
  "audit_record",
]);

const ALWAYS_OPERATIONAL: ReadonlySet<StoreResourceKind> = new Set<StoreResourceKind>([
  "capture",
  "candidate",
  "signal",
  "entity_cache",
  "working_state",
]);

/**
 * Resolve the tier from the resource. `memory_episode` is fortress only when
 * it is organizational and a promotion has committed it. Returns null for a
 * resource this contract does not know, which callers must treat as a denial.
 */
export function resolveStoreTier(
  resource: StoreResourceKind,
  scope: PromotionScope,
  promotedAt?: string | null
): StoreTier | null {
  if (ALWAYS_FORTRESS.has(resource)) return "fortress";
  if (ALWAYS_OPERATIONAL.has(resource)) return "operational";
  if (resource === "memory_episode") {
    return scope === "organizational" && isNonBlank(promotedAt) ? "fortress" : "operational";
  }
  return null;
}

const isMutation = (operation: StoreOperation): boolean => operation !== "read";

function checkGrant(principal: AccessPrincipal, required: string, now: Date): Verdict | null {
  const grant = principal.grant;
  if (!grant) {
    return deny("GRANT_REQUIRED", `${principal.kind} ${principal.id} holds no grant; ${required} required`);
  }
  if (!isNonBlank(grant.id) || !isNonBlank(grant.tenantId)) {
    return deny("GRANT_INVALID", "grant has an empty id or tenant");
  }
  if (grant.store !== GRANT_STORE || grant.issuer !== GRANT_ISSUER) {
    return deny("GRANT_INVALID", `grant ${grant.id} is not a ${GRANT_STORE} row issued by ${GRANT_ISSUER}`);
  }
  if (grant.tenantId !== principal.tenantId) {
    return deny("TENANT_MISMATCH", `grant ${grant.id} was issued for a different tenant`);
  }
  if (grant.revokedAt !== null && grant.revokedAt !== undefined) {
    return deny("GRANT_REVOKED", `grant ${grant.id} was revoked`);
  }
  const nowMs = now.getTime();
  if (Number.isNaN(nowMs)) {
    return deny("GRANT_INVALID", "the evaluation time is not a valid date");
  }
  const expiresMs = typeof grant.expiresAt === "string" ? Date.parse(grant.expiresAt) : Number.NaN;
  if (Number.isNaN(expiresMs)) {
    return deny("GRANT_INVALID", `grant ${grant.id} has a missing or unparseable expiry`);
  }
  if (expiresMs <= nowMs) {
    return deny("GRANT_EXPIRED", `grant ${grant.id} expired at ${grant.expiresAt}`);
  }
  if (!Array.isArray(grant.scopes) || !grant.scopes.includes(required)) {
    return deny("GRANT_SCOPE_MISMATCH", `grant ${grant.id} does not carry ${required}`);
  }
  return null;
}

function scopeOwnershipDenial(principal: AccessPrincipal, target: StoreAccessTarget): Verdict | null {
  if (target.scope === "organizational") return null;
  if (!isNonBlank(target.ownerId)) {
    return deny("SCOPE_NOT_OWNED", `${target.scope} scope data has no owner and cannot be accessed`);
  }
  if (target.scope === "human") {
    const actingFor = principal.kind === "human" ? principal.id : principal.onBehalfOf;
    if (actingFor !== target.ownerId) {
      return deny("SCOPE_NOT_OWNED", "human scope is private to its owner; no other principal may reach it");
    }
    return null;
  }
  // ai scope: bounded to the owning agent, or the platform service.
  if (principal.kind === "service") return null;
  if (principal.kind === "agent" && principal.id === target.ownerId) return null;
  return deny("SCOPE_NOT_OWNED", "ai continuity scope is bounded to its owning agent");
}

export function evaluateStoreAccess(
  principal: AccessPrincipal,
  target: StoreAccessTarget,
  now: Date = new Date()
): StoreAccessDecision {
  const tier = resolveStoreTier(target.resource, target.scope, target.promotedAt);
  const verdict = judge(principal, target, tier, now);
  return {
    ...verdict,
    tier,
    audit: {
      principalKind: principal.kind,
      principalId: principal.id,
      onBehalfOf: principal.onBehalfOf ?? null,
      host: principal.host ?? null,
      grantId: principal.grant?.id ?? null,
      tenantId: target.tenantId,
      resource: target.resource,
      operation: target.operation,
    },
  };
}

function judge(
  principal: AccessPrincipal,
  target: StoreAccessTarget,
  tier: StoreTier | null,
  now: Date
): Verdict {
  if (!isNonBlank(principal.id) || !isNonBlank(principal.tenantId) || !isNonBlank(target.tenantId)) {
    return deny("IDENTITY_REQUIRED", "principal id, principal tenant and target tenant must all be non-empty");
  }
  if (tier === null) {
    return deny("RESOURCE_UNKNOWN", `${String(target.resource)} is not a store resource this contract knows`);
  }
  if (!STORE_OPERATIONS.includes(target.operation)) {
    return deny("OPERATION_UNKNOWN", `${String(target.operation)} is not a store operation`);
  }
  if (principal.tenantId !== target.tenantId) {
    return deny("TENANT_MISMATCH", "principal and target belong to different tenants");
  }

  const ownership = scopeOwnershipDenial(principal, target);
  if (ownership) return ownership;

  return tier === "fortress" ? evaluateFortress(principal, target, now) : evaluateOperational(principal, target, now);
}

function evaluateOperational(principal: AccessPrincipal, target: StoreAccessTarget, now: Date): Verdict {
  if (!DIRECT_PRINCIPALS.has(principal.kind)) {
    return deny(
      "PRINCIPAL_NOT_PERMITTED",
      `${principal.kind} never holds a store connection; resolve the call to the agent or human it acts for`
    );
  }

  if (target.operation === "delete") {
    if (principal.kind !== "service") {
      return deny("PRINCIPAL_NOT_PERMITTED", "only a platform service may delete operational records");
    }
    return (
      checkGrant(principal, ACCESS_GRANT_SCOPES.operationalDelete, now) ??
      allow("direct", "service deletion of an operational record")
    );
  }

  if (principal.kind === "external") {
    if (target.scope !== "organizational") {
      return deny("SCOPE_NOT_OWNED", "external callers reach organizational scope only");
    }
    if (target.operation === "revoke") {
      return deny("EXTERNAL_WRITE_NOT_PERMITTED", "external callers may not revoke records");
    }
    if (isMutation(target.operation) && !EXTERNAL_WRITABLE.has(target.resource)) {
      return deny(
        "EXTERNAL_WRITE_NOT_PERMITTED",
        `external callers may write capture, candidates, signals and episodes, not ${target.resource}`
      );
    }
  }

  const required = isMutation(target.operation)
    ? ACCESS_GRANT_SCOPES.operationalWrite
    : ACCESS_GRANT_SCOPES.operationalRead;
  const grantDenial = checkGrant(principal, required, now);
  if (grantDenial) return grantDenial;

  return allow(
    "direct",
    `${principal.kind} ${target.operation} on operational ${target.resource}`,
    principal.kind === "external" ? "redacted" : "none"
  );
}

function evaluateFortress(principal: AccessPrincipal, target: StoreAccessTarget, now: Date): Verdict {
  if (target.scope !== "organizational") {
    return deny(
      "SCOPE_NOT_FORTRESS_ELIGIBLE",
      `${target.scope} scope is never canonical by default; only organizational scope lives in the fortress`
    );
  }

  if (target.operation === "delete") {
    return deny("FORTRESS_APPEND_ONLY", "the fortress is append-oriented; supersede or revoke instead of deleting");
  }

  if (isMutation(target.operation)) {
    if (principal.kind !== "service") {
      return deny(
        "FORTRESS_DIRECT_ACCESS",
        `${principal.kind} may not ${target.operation} the fortress; submit an operational candidate for promotion`,
        "operational_candidate"
      );
    }
    return (
      checkGrant(principal, ACCESS_GRANT_SCOPES.canonicalWrite, now) ??
      allow("promotion_queue", `service ${target.operation} behind an approved promotion`)
    );
  }

  // read
  if (principal.kind === "service") {
    const direct = checkGrant(principal, ACCESS_GRANT_SCOPES.fortressRead, now);
    if (!direct) return allow("direct", "service read of the fortress");
  }
  if (!DIRECT_PRINCIPALS.has(principal.kind) && principal.kind !== "browser") {
    return deny(
      "PRINCIPAL_NOT_PERMITTED",
      `${principal.kind} never reads the fortress; it receives projections via an agent or human`
    );
  }
  const grantDenial = checkGrant(principal, ACCESS_GRANT_SCOPES.projectionRead, now);
  if (grantDenial) return grantDenial;
  return allow(
    "projection",
    `${principal.kind} reads the fortress only through an authorized projection`,
    principal.kind === "external" ? "redacted" : "policy"
  );
}

// ---------------------------------------------------------------------------
// Memory episodes — same technique
// ---------------------------------------------------------------------------

export interface MemoryEpisodeFacts {
  tenantId: string;
  scope: PromotionScope;
  ownerId?: string | null;
  promotionState: PromotionState | null;
  /** Set once a promotion has committed this episode to the fortress. Read from the stored record. */
  promotedAt: string | null;
}

/**
 * An episode is fortress only if it is organizational and has actually been
 * promoted. Superseded or revoked episodes that were once promoted stay in the
 * fortress (append-oriented); a candidate that never promoted never enters it.
 */
export function classifyEpisodeTier(facts: MemoryEpisodeFacts): StoreTier {
  return resolveStoreTier("memory_episode", facts.scope, facts.promotedAt) ?? "operational";
}

export function evaluateEpisodeAccess(
  principal: AccessPrincipal,
  episode: MemoryEpisodeFacts,
  operation: StoreOperation,
  now: Date = new Date()
): StoreAccessDecision {
  return evaluateStoreAccess(
    principal,
    {
      tenantId: episode.tenantId,
      resource: "memory_episode",
      operation,
      scope: episode.scope,
      ownerId: episode.ownerId ?? null,
      promotedAt: episode.promotedAt,
    },
    now
  );
}
