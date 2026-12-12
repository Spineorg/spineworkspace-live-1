/**
 * Connector Marketplace — canonical connection contract.
 *
 * A connector connection is described by four INDEPENDENT facts. They are not
 * a single status ladder: a connection can be connected and not executable, or
 * executable and not ingestible, or ingestible and not persistent. Collapsing
 * them into one "connected" badge is the failure this contract exists to stop.
 *
 *   connected   — the owning authority (host / Integration Manager / One
 *                 Access) has confirmed a live authorization
 *   executable  — the Capability Fabric has resolved a route through it
 *   ingestible  — authority-confirmed scopes permit REQUESTING governed
 *                 ingestion through the Loader (never a Spine write)
 *   persistent  — the Spine writer's store has independently read back
 *                 landed records
 *
 * Canon (ADR-2026-09-15-01 invariant 7, ADR-2026-09-04-06):
 *   - SpineWorkspace does not own external accounts, credentials, provider
 *     connections or source records. A connection here is a governed
 *     REFERENCE: provider key, authorization state, health, scope, evidence.
 *     No credential, token, or reusable handle is carried or stored.
 *   - Discovery is automatic; access is never assumed; action is never
 *     automatic. A marketplace listing or a connect request is a context
 *     hint, never execution authority. Capability resolution re-checks
 *     authorization, health, binding, policy and approval at use time.
 *   - A connector never writes to Spine. Data reaches the Spine only through
 *     Loader -> raw immutable capture -> parse -> normalize -> resolve ->
 *     candidate -> validate/score -> governed writer. Source systems stay
 *     authoritative for their own domain records.
 *   - Installation is not execution authority.
 */

import { z } from "zod";

// ============================================================================
// ENUMERATIONS
// ============================================================================

/** Managed = provisioned by SpineWorkspace. Own = the customer's own connector. */
export type ConnectorKind = "managed" | "own";

/** Tri-state fact. `unknown` is a real answer, not a placeholder for `no`. */
export type FactState = "yes" | "no" | "unknown";

/**
 * `pending` = a reference was requested in the marketplace but the owning
 * authority has not confirmed it. Pending is never treated as connected.
 */
export type ConnectionAuthorizationStatus =
  | "pending"
  | "active"
  | "expired"
  | "revoked"
  | "degraded";

/** Who holds the credential. Descriptive only — never a pointer to it. */
export type CredentialCustody = "host" | "integration-manager" | "customer-owned" | "unspecified";

/** The authority that confirms authorization state for a connection. */
export type AuthorityKind = "host" | "integration-manager" | "one-access";

export type ConnectionHealth =
  | "healthy"
  | "degraded"
  | "expired"
  | "suspended"
  | "configuration-required"
  | "unknown";

export type ConnectionTransport = "mcp" | "host_api" | "native_oauth" | "local" | "a2a";

export type ConnectionGrantStatus =
  | "active"
  | "pending-approval"
  | "denied"
  | "revoked"
  | "expired"
  | "restricted";

export type ConsumerKind = "host" | "agent" | "service" | "external-app";

export type ConsumerStatus = "active" | "revoked";

export type ProvenanceSource = "marketplace" | "host-discovery" | "manual";

export type OwnerKind = "user" | "service" | "tenant";

export type CapabilityRiskClass = "read" | "draft" | "internal_write" | "external_write";

// ============================================================================
// FACTS
// ============================================================================

export interface FactEvidence {
  /** Which authority produced this observation (e.g. "spine-store.readback"). */
  source: string;
  /** ISO timestamp of the observation. */
  observedAt: string;
  /** Optional opaque reference to the evidence record. */
  ref?: string;
}

export interface ConnectionFact {
  state: FactState;
  /** Human-readable reason. Always present, including for `yes`. */
  reason: string;
  evidence?: FactEvidence;
}

export interface ConnectionFacts {
  connected: ConnectionFact;
  executable: ConnectionFact;
  ingestible: ConnectionFact;
  persistent: ConnectionFact;
}

/** Raw observations the facts are derived from. Never persisted as facts. */
export interface FactInputs {
  authorizationStatus: ConnectionAuthorizationStatus;
  health: ConnectionHealth;
  revokedAt: string | null;
  /** When the owning authority confirmed the authorization. Null = unconfirmed. */
  authorityConfirmedAt: string | null;
  grantedScopes: string[];
  /** Count of capability routes the Capability Fabric has enabled. */
  enabledCapabilityRouteCount: number;
  /** Count of declared (hint-only) routes, enabled or not. */
  declaredCapabilityRouteCount: number;
  /** Capability Fabric attestation. Absent means resolution is unverified. */
  capabilityResolution: { verifiedAt: string; source: string } | null;
  /** Count of granted scopes that permit reading source data. */
  ingestibleScopeCount: number;
  /** Independent readback from the Spine store. Absent means unverified. */
  persistenceReadback: {
    verifiedAt: string | null;
    recordCount: number | null;
    source: string;
  } | null;
}

/**
 * Derive the four independent facts from raw observations.
 *
 * Pure and total: every input produces a fact with a reason. Downstream owners
 * (Capability Fabric reads `executable`, the Projection Engine reads
 * `persistent`) consume these rather than re-deriving their own truth.
 */
export function deriveConnectionFacts(input: FactInputs): ConnectionFacts {
  const revoked = input.revokedAt !== null || input.authorizationStatus === "revoked";

  const connected: ConnectionFact = revoked
    ? {
        state: "no",
        reason: "Authorization was revoked; the connection holds no live grant.",
        evidence: { source: "connector-marketplace.authorization", observedAt: input.revokedAt ?? "" },
      }
    : input.authorizationStatus === "pending" || !input.authorityConfirmedAt
      ? {
          state: "unknown",
          reason:
            "Reference recorded, but the owning authority has not confirmed an authorization. Listing or requesting a connector does not grant access.",
        }
      : input.authorizationStatus === "active"
        ? {
            state: "yes",
            reason: "The owning authority confirmed an active authorization.",
            evidence: {
              source: "connector-marketplace.authority",
              observedAt: input.authorityConfirmedAt,
            },
          }
        : input.authorizationStatus === "expired"
          ? {
              state: "no",
              reason: "Authorization expired and must be re-consented with the owning authority.",
              evidence: {
                source: "connector-marketplace.authority",
                observedAt: input.authorityConfirmedAt,
              },
            }
          : {
              state: "unknown",
              reason: "Authorization is degraded; validity could not be confirmed.",
              evidence: {
                source: "connector-marketplace.authority",
                observedAt: input.authorityConfirmedAt,
              },
            };

  const executable: ConnectionFact =
    connected.state !== "yes"
      ? {
          state: "unknown",
          reason: "Executability cannot be established without a confirmed authorization.",
        }
      : input.enabledCapabilityRouteCount > 0 && input.capabilityResolution
        ? {
            state: "yes",
            reason: `Capability Fabric resolved ${input.enabledCapabilityRouteCount} route${
              input.enabledCapabilityRouteCount === 1 ? "" : "s"
            }. Authorization, health, policy and approval are still re-checked at use time.`,
            evidence: {
              source: input.capabilityResolution.source,
              observedAt: input.capabilityResolution.verifiedAt,
            },
          }
        : input.declaredCapabilityRouteCount > 0
          ? {
              state: "unknown",
              reason:
                "Capabilities are declared but the Capability Fabric has not resolved a route; they are hints, not execution authority.",
            }
          : {
              state: "no",
              reason:
                "Connected, but no capability route is declared or resolved — installation is not execution authority.",
            };

  const ingestible: ConnectionFact =
    connected.state !== "yes"
      ? {
          state: "unknown",
          reason: "Ingestion permission cannot be established without a confirmed authorization.",
        }
      : input.ingestibleScopeCount > 0
        ? {
            state: "yes",
            reason: `${input.ingestibleScopeCount} authority-confirmed scope${
              input.ingestibleScopeCount === 1 ? " permits" : "s permit"
            } requesting governed ingestion through the Loader. This connection never writes to the Spine.`,
            evidence: {
              source: "connector-marketplace.authority",
              observedAt: input.authorityConfirmedAt ?? "",
            },
          }
        : {
            state: "no",
            reason: "No authority-confirmed scope permits reading source data for ingestion.",
            evidence: {
              source: "connector-marketplace.authority",
              observedAt: input.authorityConfirmedAt ?? "",
            },
          };

  const readback = input.persistenceReadback;
  const persistent: ConnectionFact =
    !readback || !readback.verifiedAt
      ? {
          state: "unknown",
          reason: "No independent readback from the Spine store; persistence is unverified.",
        }
      : (readback.recordCount ?? 0) > 0
        ? {
            state: "yes",
            reason: `${readback.recordCount} record${
              readback.recordCount === 1 ? "" : "s"
            } read back from the Spine writer's store. The source system remains authoritative for these records.`,
            evidence: {
              source: readback.source,
              observedAt: readback.verifiedAt,
            },
          }
        : {
            state: "no",
            reason: "Readback found no landed records for this connection.",
            evidence: { source: readback.source, observedAt: readback.verifiedAt },
          };

  return { connected, executable, ingestible, persistent };
}

// ============================================================================
// CONNECTION RECORD
// ============================================================================

export interface ConnectorOwner {
  actorId: string;
  kind: OwnerKind;
  displayName?: string;
}

export interface ConnectorProvenance {
  source: ProvenanceSource;
  discoveredAt: string;
  hostId?: string;
  installationId?: string;
  evidenceRef?: string;
}

export interface ConnectorGrant {
  grantId: string;
  connectionId: string;
  tenantId: string;
  scopes: string[];
  status: ConnectionGrantStatus;
  consent: Record<string, unknown>;
  grantedBy: string;
  grantedAt: string;
  expiresAt?: string;
  revokedAt?: string;
  revokedBy?: string;
  revokeReason?: string;
}

export interface AuthorizedConsumer {
  consumerId: string;
  connectionId: string;
  kind: ConsumerKind;
  ref: string;
  label: string;
  status: ConsumerStatus;
  addedBy: string;
  addedAt: string;
  revokedAt?: string;
}

export interface CapabilityRoute {
  routeId: string;
  connectionId: string;
  capabilityId: string;
  operation: string;
  riskClass: CapabilityRiskClass;
  requiresApproval: boolean;
  /** True only when the Capability Fabric has resolved this route. */
  enabled: boolean;
}

export interface ConnectorConnection {
  connectionId: string;
  tenantId: string;
  workspaceId: string;
  provider: string;
  kind: ConnectorKind;
  displayName: string;
  transport: ConnectionTransport;
  owner: ConnectorOwner;
  provenance: ConnectorProvenance;
  authorizationStatus: ConnectionAuthorizationStatus;
  health: ConnectionHealth;
  grantedScopes: string[];
  requestedScopes: string[];
  /** Who holds the credential. Descriptive only; no pointer or handle is stored. */
  custody: CredentialCustody;
  /** The authority that confirmed (or has yet to confirm) authorization. */
  authority: {
    kind: AuthorityKind | null;
    confirmedAt: string | null;
    evidenceRef?: string;
  };
  /** Source systems remain authoritative for their own domain records. */
  sourceAuthority: "external";
  capabilityVersion: string;
  facts: ConnectionFacts;
  grants: ConnectorGrant[];
  consumers: AuthorizedConsumer[];
  capabilityRoutes: CapabilityRoute[];
  createdAt: string;
  updatedAt: string;
  revokedAt?: string;
  revokedBy?: string;
  revokeReason?: string;
}

// ============================================================================
// REQUEST / RESPONSE SCHEMAS
// ============================================================================

const scopeSchema = z.string().trim().min(1).max(256);

/** A declared capability is a hint. Only the Capability Fabric enables a route. */
export const DeclaredCapabilitySchema = z
  .object({
    capabilityId: z.string().trim().min(1).max(256),
    operation: z.string().trim().min(1).max(256),
    riskClass: z.enum(["read", "draft", "internal_write", "external_write"]),
    requiresApproval: z.boolean().default(true),
  })
  .strict();

export const ConsumerRequestSchema = z
  .object({
    kind: z.enum(["host", "agent", "service", "external-app"]),
    ref: z.string().trim().min(1).max(256),
    label: z.string().trim().min(1).max(256),
  })
  .strict();

/**
 * Connect request. Strict on purpose: a browser can request a reference, but it
 * cannot assert granted scopes, enabled routes, authorized consumers, or carry
 * a credential. Unknown keys are rejected rather than silently dropped.
 */
export const ConnectConnectionSchema = z
  .object({
    provider: z.string().trim().min(1).max(128),
    kind: z.enum(["managed", "own"]).default("managed"),
    displayName: z.string().trim().min(1).max(256),
    workspaceId: z.string().trim().min(1).max(256),
    transport: z.enum(["mcp", "host_api", "native_oauth", "local", "a2a"]),
    custody: z
      .enum(["host", "integration-manager", "customer-owned", "unspecified"])
      .default("unspecified"),
    requestedScopes: z.array(scopeSchema).max(128).default([]),
    consent: z.record(z.string(), z.unknown()).default({}),
    capabilityVersion: z.string().trim().min(1).max(64).default("1"),
    provenance: z
      .object({
        source: z.enum(["marketplace", "host-discovery", "manual"]),
        hostId: z.string().trim().max(256).optional(),
        installationId: z.string().trim().max(256).optional(),
        evidenceRef: z.string().trim().max(512).optional(),
      })
      .strict()
      .default({ source: "marketplace" }),
    declaredCapabilities: z.array(DeclaredCapabilitySchema).max(256).default([]),
  })
  .strict();

export type ConnectConnectionInput = z.infer<typeof ConnectConnectionSchema>;

/** Confirmation from the owning authority. Service-principal only. */
export const AuthorityConfirmationSchema = z
  .object({
    authority: z.enum(["host", "integration-manager", "one-access"]),
    status: z.enum(["active", "expired", "degraded"]),
    health: z
      .enum(["healthy", "degraded", "expired", "suspended", "configuration-required", "unknown"])
      .default("unknown"),
    grantedScopes: z.array(scopeSchema).max(128).default([]),
    evidenceRef: z.string().trim().min(1).max(512),
    expiresAt: z.string().datetime().optional(),
  })
  .strict();

export type AuthorityConfirmationInput = z.infer<typeof AuthorityConfirmationSchema>;

/** Capability Fabric resolution. Service-principal only. */
export const CapabilityResolutionSchema = z
  .object({
    verifiedAt: z.string().datetime(),
    source: z.string().trim().min(1).max(256),
    routes: z
      .array(
        z
          .object({
            capabilityId: z.string().trim().min(1).max(256),
            operation: z.string().trim().min(1).max(256),
            enabled: z.boolean(),
          })
          .strict()
      )
      .max(256),
  })
  .strict();

export type CapabilityResolutionInput = z.infer<typeof CapabilityResolutionSchema>;

export const RevokeConnectionSchema = z.object({
  reason: z.string().trim().min(1).max(512),
});

export type RevokeConnectionInput = z.infer<typeof RevokeConnectionSchema>;

export const AuthorizeConsumerSchema = ConsumerRequestSchema;
export type AuthorizeConsumerInput = z.infer<typeof AuthorizeConsumerSchema>;

/** Readback from the governed Spine writer. Service-principal only. */
export const PersistenceReadbackSchema = z
  .object({
    verifiedAt: z.string().datetime(),
    recordCount: z.number().int().min(0).nullable(),
    source: z.string().trim().min(1).max(256),
  })
  .strict();

export type PersistenceReadbackInput = z.infer<typeof PersistenceReadbackSchema>;

// ============================================================================
// SCOPE CLASSIFICATION
// ============================================================================

/**
 * Scopes that permit reading source data into the Spine. Deliberately
 * conservative: an unrecognised scope is NOT treated as ingestible, so a
 * connection never claims ingestion permission it was not granted.
 */
const INGESTIBLE_SCOPE_PATTERN = /(^|[.:_-])(read|readonly|read_only|list|export|sync)([.:_-]|$)/i;

export function isIngestibleScope(scope: string): boolean {
  return INGESTIBLE_SCOPE_PATTERN.test(scope);
}

export function countIngestibleScopes(scopes: readonly string[]): number {
  return scopes.filter(isIngestibleScope).length;
}
