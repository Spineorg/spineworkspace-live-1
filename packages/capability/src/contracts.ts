/**
 * Canonical Capability Fabric contracts.
 *
 * The conceptual hierarchy this file encodes:
 *
 *   USER INTENT → Semantic Capability → Tool Capability → Connection
 *               → Governance → Authorized Execution Command
 *
 * Provider identity lives on ToolCapability and below. It must not leak upward
 * into SemanticCapability or into Workbench semantics.
 */

/** Minimal structural JSON Schema. Deliberately not a provider-specific type. */
export interface JSONSchema {
  readonly type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
  readonly properties?: Readonly<Record<string, JSONSchema>>;
  readonly items?: JSONSchema;
  readonly required?: readonly string[];
  readonly enum?: readonly (string | number | boolean | null)[];
  readonly format?: string;
  readonly description?: string;
  readonly additionalProperties?: boolean | JSONSchema;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly minimum?: number;
  readonly maximum?: number;
}

export type EffectOperation = "create" | "update" | "delete" | "send" | "transition" | "read";

/**
 * What one invocation of a tool capability changes in provider reality.
 *
 * The execution plan stamps its expected effects from this signature and the
 * connector reports observed effects from the same signature, so reconciliation
 * compares like with like instead of two independently invented shapes.
 */
export interface EffectSignature {
  readonly kind: string;
  readonly operation: EffectOperation;
  readonly targetType: string;
}

export type RiskClass = "read" | "low" | "medium" | "high" | "critical";
export type Reversibility = "reversible" | "compensatable" | "irreversible";

export const RISK_CLASSES: readonly RiskClass[] = [
  "read",
  "low",
  "medium",
  "high",
  "critical",
] as const;

export const REVERSIBILITIES: readonly Reversibility[] = [
  "reversible",
  "compensatable",
  "irreversible",
] as const;

/**
 * A semantic capability is what a human or Twin means, expressed without any
 * provider. `email.send`, `crm.account.update`, `finance.refund.issue`.
 */
export interface SemanticCapability {
  readonly id: string;
  readonly domain: string;
  readonly name: string;
  readonly description: string;
  readonly inputSchema: JSONSchema;
  readonly outputSchema?: JSONSchema;

  /**
   * The 09 §4 semantic intent phrase: the provider-free statement of what the
   * capability means to a human or Twin. OPTIONAL/additive for backward
   * compatibility — a SemanticCapability constructed without it stays valid and
   * existing literals compile unchanged.
   */
  readonly semanticIntent?: string;

  /**
   * The 09 §4 evidence requirements a governed invocation of this capability
   * must satisfy (e.g. required receipts/attestations). OPTIONAL/additive for
   * backward compatibility — a SemanticCapability constructed without it stays
   * valid and existing literals compile unchanged.
   */
  readonly evidenceRequirements?: readonly string[];

  /**
   * The 09 §4 governing policy references that apply to this capability.
   * OPTIONAL/additive for backward compatibility — a SemanticCapability
   * constructed without it stays valid and existing literals compile unchanged.
   */
  readonly policyRefs?: readonly string[];
}

/**
 * A tool capability is a versioned provider binding of a semantic capability.
 * `gmail.email.send@2`, `salesforce.account.update@3`.
 */
/**
 * Governing execution route for a tool capability. `connector` dispatches
 * through the Connector service (provider credentials live there);
 * `mcp_pool` dispatches through the MCP Pool governed invocation surface.
 * `spine_plane` marks a read served by the tenant's own Spine planes
 * (canonical or cache) — it is never dispatched through Hermes; the canonical
 * read surface serves it directly. Default is `connector`. The resolved route
 * is stamped into the immutable execution plan, so the approved planHash
 * binds the route choice.
 */
export type CapabilityRoute = "connector" | "mcp_pool" | "spine_plane";

/**
 * Federation transport: HOW a host exposes a capability at discovery/binding
 * time (09 §4/§5). This is ORTHOGONAL to the server-side {@link CapabilityRoute}
 * union: `route` names the two server dispatchers the runtime operates
 * (`connector` | `mcp_pool`, stamped into the immutable ExecutionPlan and bound
 * by planHash), whereas `transport` describes the exposure mechanism a host
 * advertised. `local`, `a2a`, `host_api` and `native_oauth` are transports, not
 * server routes, so they do not contradict the frozen route set (see
 * ADR-2026-09-11-02 and ADR-2026-09-03-01). Purely descriptive/additive: it is
 * never added to the ExecutionPlan body and never affects planHash.
 */
export type CapabilityTransport = "mcp" | "host_api" | "native_oauth" | "local" | "a2a";

/**
 * Resolver custody for a concrete tool capability.
 *
 * Execution lanes: `host`, `managed`, `iw-native` — a provider-side action
 * runs through one of these after Governance approves it.
 * Read planes: `spine-canonical`, `spine-cache` — Spine-native reads resolve
 * against tenant-scoped truth, never a provider credential. A tool carrying a
 * read-plane kind MUST be `riskClass: "read"`; mutating tools cannot resolve
 * through a Spine data plane.
 */
export type CapabilitySourceKind =
  | "host"
  | "spine-canonical"
  | "managed"
  | "iw-native"
  | "spine-cache";

/**
 * Federated (write-blast-radius) risk taxonomy from 09 §4:
 * `read` < `draft` < `internal_write` < `external_write`. This is DISTINCT from
 * the load-bearing severity-magnitude {@link RiskClass} (`read|low|medium|high|critical`)
 * that drives resolution ordering and governance thresholds. The two vocabularies
 * are reconciled by an explicit mapping in `risk-taxonomy.ts` (NOT duplicated or
 * merged); only `read` is shared verbatim.
 */
export type FederatedRiskClass = "read" | "draft" | "internal_write" | "external_write";

export interface ToolCapability {
  readonly id: string;
  readonly capabilityId: string;

  readonly provider: string;
  readonly version: string;

  readonly connectionType: string;
  readonly operation: string;

  readonly inputSchema: JSONSchema;
  readonly outputSchema?: JSONSchema;

  readonly riskClass: RiskClass;
  readonly reversibility: Reversibility;

  readonly effectSignature: EffectSignature;

  readonly scopes: readonly string[];
  readonly enabled: boolean;

  /**
   * Explicit resolver custody from the durable registry. Optional so the
   * existing static catalogue remains backward-compatible; absence is treated
   * as legacy composition metadata, never as proof that a tool is managed.
   */
  readonly sourceKind?: CapabilitySourceKind;

  /** Governing execution route. Omitted = "connector". */
  readonly route?: CapabilityRoute;

  /**
   * Optional federation transport describing HOW the host exposed this
   * capability (09 §4). Purely descriptive and orthogonal to {@link route};
   * additive so existing tools/plans are unaffected. Not stamped into the plan.
   */
  readonly transport?: CapabilityTransport;

  /**
   * Optional governed semantic adaptation contract. Describes how an abstract
   * business capability maps to this specific provider target entity/operation.
   */
  readonly governedSemanticAdapter?: {
    readonly semanticRole: string;
    readonly description: string;
    readonly targetEntity: string;
    readonly businessCapability: string;
  };
}

/** Tenant-owned, credentialled instance of a connector definition. */
export type ConnectionStatus = "healthy" | "degraded" | "expired" | "revoked" | "unavailable";

export interface Connection {
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly connectorId: string;
  readonly connectionType: string;
  readonly provider: string;
  readonly grantedScopes: readonly string[];
  readonly status: ConnectionStatus;
  readonly ownerActorId?: string;
  readonly lastCheckedAt?: string;
}

/**
 * Authorization lifecycle state of a federated {@link ConnectionBinding}
 * (09 §4/§5). Distinct from {@link ConnectionStatus} (the runtime `Connection`
 * health/credential state) and from the `health` axis below.
 */
export type ConnectionBindingAuthorizationStatus = "active" | "expired" | "revoked" | "degraded";

/**
 * Operational health of a federated binding (09 §4). This is the OPERATIONAL
 * axis only — `revoked` deliberately does NOT live here; it moved to the
 * separate authorization axis {@link ConnectionBindingAuthorizationStatus}.
 *
 * VOCABULARY-SPLIT NOTE (intended divergence): the pre-existing canonical
 * `cnb_` ENTITY `health` column (`packages/spine-schema/src/tenant-schema.ts`)
 * enumerates `healthy | degraded | revoked | error`, which overloads operational
 * health with authorization (`revoked`) and a generic failure state (`error`).
 * This runtime type splits that overloaded column into two orthogonal axes:
 * operational `health` (`healthy | degraded | unavailable`) and authorization
 * {@link ConnectionBindingAuthorizationStatus} (`active | expired | revoked |
 * degraded`). The split is intentional; consequently the two `health` value
 * sets no longer match. A future persistence layer that maps this runtime type
 * onto the entity's `health` column MUST translate explicitly and MUST NOT
 * silently drop or mis-coerce the entity's `revoked`/`error` values — map
 * entity `revoked` → runtime `authorizationStatus = "revoked"` (and leave
 * runtime `health` operational), and map entity `error` → runtime `health =
 * "unavailable"`. See gap G-34 in
 * docs/canonical/17-IMPLEMENTATION-ALIGNMENT-AND-GAP-REGISTER.md.
 */
export type ConnectionBindingHealth = "healthy" | "degraded" | "unavailable";

/**
 * Runtime ConnectionBinding — the discovery/binding record for a federated
 * capability exposed by a host (09 §4/§5 lifecycle: discover → normalize →
 * bind → review → grant → resolve → execute → reconcile → revoke).
 *
 * DELIBERATELY DISTINCT from two other "binding/connection" concepts, and the
 * distinction is load-bearing — do NOT conflate:
 *   1. the canonical `ConnectionBinding` ENTITY (`packages/spine-schema`,
 *      `kind: "entity"`, prefix `cnb_`, canonical_table `connection_binding`) —
 *      the persisted spine entity; this runtime type is its in-memory shape at
 *      the fabric boundary, not the entity itself; and
 *   2. the tenant-owned runtime {@link Connection} type above (the credentialled
 *      instance with {@link ConnectionStatus}) — a different thing entirely.
 *
 * Additive: introducing this type does not alter the ExecutionPlan or planHash.
 */
export interface ConnectionBinding {
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  /** The federating host that exposed the capability. */
  readonly host: string;
  readonly provider?: string;
  readonly transport: CapabilityTransport;
  readonly authorizationStatus: ConnectionBindingAuthorizationStatus;
  readonly grantedScopes: readonly string[];
  readonly discoveredAt: string;
  readonly expiresAt?: string;
  readonly capabilityVersion: string;
  readonly health: ConnectionBindingHealth;
  readonly policyRefs: readonly string[];
}

/**
 * The 09 §4 federation route DESCRIPTOR: a per-binding discovery/eligibility
 * record the resolver evaluates business intent, context, identity, task type,
 * policy, scope, risk, health and budget against. This is a NEW, distinctly
 * named additive type — it does NOT rename or replace the frozen
 * {@link CapabilityRoute} union. The server-side dispatcher choice stamped into
 * the immutable plan remains that union; whether to eventually rename the union
 * to resolve the 09 §4 name collision is a founder decision (see G-32 /
 * ADR-2026-09-11-01) and is intentionally left open here.
 */
export interface CapabilityRouteDescriptor {
  readonly capabilityId: string;
  readonly connectionBindingId: string;
  readonly routeId: string;
  readonly toolOrActionName: string;
  readonly transport: CapabilityTransport;
  readonly riskClass: FederatedRiskClass;
  readonly requiresApproval: boolean;
  readonly allowedRoles: readonly string[];
  readonly allowedTaskTypes: readonly string[];
  readonly estimatedCost?: string;
  readonly latencyClass?: "fast" | "standard" | "slow";
}

/**
 * The fully bound triple that governance and execution operate on. Nothing
 * downstream of resolution is allowed to re-pick a provider or a connection.
 */
export interface ResolvedCapability {
  readonly semanticCapability: SemanticCapability;
  readonly toolCapability: ToolCapability;
  readonly connectionId: string;
  readonly tenantId: string;
  readonly workspaceId: string;
}

/** Actor/authority context resolved by One Auth, never supplied by a browser. */
export interface ActorContext {
  readonly actorId: string;
  readonly actorType: "human" | "twin" | "agent" | "service";
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly roles: readonly string[];
  readonly permissions: readonly string[];
}

/** Where an intent originated. Used for evidence and for Twin non-authority. */
export interface WorkDomainAuthority {
  readonly version: 1;
  readonly source: "spine.work_records";
  readonly workId: string;
  readonly domainId: string;
  readonly revision: number;
  readonly writeIntentId: string;
  readonly target: {
    readonly capabilityId: "crm.account.update";
    readonly canonicalId: string;
    readonly entityVersion: number;
    readonly domainId: string;
    readonly provider: string;
    readonly providerRecordId: string;
    readonly intakeEventId: string;
    readonly intakeEventHash: string;
    readonly personalIntake?: {
      readonly activationId: string; readonly grantId: string; readonly intentId: string;
      readonly intentVersion: number; readonly portalId: string; readonly cacheEntityId: string;
      readonly eventId: string; readonly eventHash: string; readonly entityVersion: number;
    };
  };
}

export interface ExecutionContext {
  /** Trusted owner read only. Never deserialized from a prepare request. */
  readonly domainAuthority?: WorkDomainAuthority;
  readonly correlationId: string;
  readonly origin: "workbench" | "twin" | "mcp" | "automation";
  readonly workId?: string;
  readonly entityId?: string;
  readonly entityType?: string;
  /** Explicit demo mode. Fixture data may only be served when this is true. */
  readonly demoMode?: boolean;
}

/** A user or Twin intent, before any provider is chosen. */
export interface CapabilityIntent {
  readonly capabilityId: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly preferredProvider?: string;
  readonly connectionId?: string;
}
