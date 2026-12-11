/**
 * Capability Resolver — the architectural entry point for external capability execution.
 *
 * Precedence Law (host-first routing):
 *   Host-controlled > Spine-canonical > Managed provider > IW-native
 *     > Spine-cache > Unresolved
 *
 * Authorization Law:
 *   If an eligible capability denies the actor authorization, resolution
 *   FAILS for every source. It must NOT fall through to another provider.
 *   An unavailable or unconfirmed route is distinct from an authorization denial.
 *
 * Boundary Law:
 *   When a One Access boundary facet is supplied, only routes the boundary can
 *   confirm are eligible: projected-but-unconfirmed, revoked, or degraded
 *   connection state removes a route from consideration — declaration alone
 *   never proves runtime access.
 *
 * The caller chooses a semantic intent ("crm.account.update"). The resolver
 * determines how that intent is satisfied. The caller never chooses Pipedream,
 * Salesforce, Nango, or any connector.
 */

import type { ExecutionBindingAuthority } from "./binding-authority";
import type {
  ActorContext,
  CapabilityIntent,
  CapabilityTransport,
  ResolvedCapability,
  SemanticCapability,
  ToolCapability,
} from "./contracts";

export type CapabilitySource =
  | "host"
  | "spine-canonical"
  | "managed"
  | "iw-native"
  | "spine-cache";

const SOURCE_PRECEDENCE: readonly CapabilitySource[] = [
  "host",
  "spine-canonical",
  "managed",
  "iw-native",
  "spine-cache",
] as const;

/**
 * Explicit terminal states. There is no silent fallback: every resolution ends
 * in exactly one of these, and the reason field carries the precise cause.
 */
export type ResolutionTerminalState =
  | "resolved_host"
  | "resolved_spine_canonical"
  | "resolved_managed"
  | "resolved_cache"
  | "activation_required"
  | "unavailable";

const SOURCE_TERMINAL_STATE: Record<CapabilitySource, ResolutionTerminalState> = {
  host: "resolved_host",
  "spine-canonical": "resolved_spine_canonical",
  managed: "resolved_managed",
  "iw-native": "resolved_managed",
  "spine-cache": "resolved_cache",
};

const FAILURE_TERMINAL_STATE: Record<ResolutionFailureReason, ResolutionTerminalState> = {
  no_capability_found: "unavailable",
  no_connection: "activation_required",
  authorization_denied: "unavailable",
  connection_unavailable: "unavailable",
  requirements_not_met: "unavailable",
};

/**
 * One Access boundary facet slice the resolver consumes. Mirrors the shape
 * emitted by the one-access service and the gateway's activated-manifest
 * plane; adapters translate, this package never imports a service.
 *
 * A projection row is CONFIRMED only when its status is `active`/`connected`.
 * Anything else — pending, degraded, revoked, expired — is connection state
 * that removes the route from eligibility.
 */
export interface ResolutionBoundaryConnection {
  readonly providerConfigKey: string;
  readonly connectionReference: string;
  readonly status: string;
  readonly host: string | null;
  readonly scopes: readonly string[];
  readonly capabilityIds: readonly string[];
  readonly updatedAt?: string | null;
}

export interface ResolutionBoundary {
  readonly confirmedConnections: readonly ResolutionBoundaryConnection[];
  readonly connectorProjections: readonly ResolutionBoundaryConnection[];
  readonly hostCapabilities: readonly string[];
  readonly managedCapabilities: readonly string[];
  readonly spineCapabilities: readonly string[];
  readonly activationState?: {
    readonly resolutionPlane?: "activated_manifest" | "connection_registry" | "unavailable";
  };
}

/**
 * Port a composing service implements to hand the resolver its One Access
 * facet. The facet is a per-request boundary, never ambient state.
 */
export interface ResolutionBoundaryLookup {
  boundaryFor(query: { tenantId: string; workspaceId?: string }): Promise<ResolutionBoundary>;
}

export interface ResolveCapabilityInput {
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly actor: ActorContext;
  readonly intent: CapabilityIntent;
  readonly context: {
    readonly correlationId: string;
    readonly origin: "workbench" | "twin" | "mcp" | "automation";
  };
  readonly requirements?: {
    readonly maxRiskClass?: "read" | "low" | "medium" | "high" | "critical";
    readonly maxReversibility?: "reversible" | "compensatable" | "irreversible";
    readonly transport?: CapabilityTransport;
    /** Freshness budget (ms) applied to spine-cache discoveries. */
    readonly maxStalenessMs?: number;
  };
  /** One Access boundary facet. Absent = pre-boundary behavior (unbounded). */
  readonly boundary?: ResolutionBoundary;
}

export interface ResolvedCapabilityEnvelope {
  readonly source: CapabilitySource;
  readonly terminalState: ResolutionTerminalState;
  readonly provider?: string;
  readonly resolved: ResolvedCapability;
  readonly authority: {
    readonly actorId: string;
    readonly scopes: readonly string[];
    readonly binding: ExecutionBindingAuthority;
  };
  readonly execution: {
    readonly transport: CapabilityTransport;
    readonly handlerRef: string;
  };
  readonly provenance: {
    readonly resolver: string;
    readonly discoveredAt: string;
    readonly source: CapabilitySource;
  };
}

export type ResolutionFailureReason =
  | "no_capability_found"
  | "no_connection"
  | "authorization_denied"
  | "connection_unavailable"
  | "requirements_not_met";

export interface ResolutionFailure {
  readonly resolved: false;
  readonly reason: ResolutionFailureReason;
  readonly terminalState: ResolutionTerminalState;
  readonly source?: CapabilitySource;
  readonly detail?: string;
}

export type ResolutionResult = ResolvedCapabilityEnvelope | ResolutionFailure;

export interface SourceDiscoveryResult {
  readonly discoveries: readonly SourceDiscovery[];
  readonly capabilityFound: boolean;
}

export interface CapabilitySourceProvider {
  readonly source: CapabilitySource;
  readonly priority: number;
  discover(input: ResolveCapabilityInput): Promise<SourceDiscoveryResult>;
}

/** Constraints discovered from the source but evaluated by authorization. */
export interface SourceAuthorizationConstraints {
  readonly allowedRoles?: readonly string[];
  readonly policyRefs?: readonly string[];
}

export interface SourceDiscovery {
  readonly source: CapabilitySource;
  readonly provider?: string;
  readonly semanticCapability: SemanticCapability;
  readonly toolCapability: ToolCapability;
  readonly connectionId: string;
  readonly connectionRef?: string;
  readonly scopes: readonly string[];
  readonly bindingAuthority: ExecutionBindingAuthority;
  readonly authorization?: SourceAuthorizationConstraints;
  readonly transport: CapabilityTransport;
  readonly handlerRef: string;
}

export interface AuthorizationChecker {
  check(
    actor: ActorContext,
    discovery: SourceDiscovery,
    input: ResolveCapabilityInput
  ): Promise<AuthorizationResult>;
}

export interface AuthorizationResult {
  readonly authorized: boolean;
  readonly reason?: string;
  readonly grantedScopes?: readonly string[];
}

export interface CapabilityResolverOptions {
  readonly providers: readonly CapabilitySourceProvider[];
  readonly authorizationChecker: AuthorizationChecker;
}

export async function resolveCapability(
  options: CapabilityResolverOptions,
  input: ResolveCapabilityInput
): Promise<ResolutionResult> {
  const sorted = [...options.providers].sort(
    (a, b) => SOURCE_PRECEDENCE.indexOf(a.source) - SOURCE_PRECEDENCE.indexOf(b.source)
  );

  let capabilityFoundInAnySource = false;
  let boundaryVetoed = false;
  let revokedProjectionSeen = false;

  for (const provider of sorted) {
    const result = await provider.discover(input);
    capabilityFoundInAnySource = capabilityFoundInAnySource || result.capabilityFound;
    const discoveries: SourceDiscovery[] = [...result.discoveries];
    if (discoveries.length === 0) continue;

    const filtered = applyRequirements(discoveries, input.requirements);
    if (filtered.length === 0) continue;

    // One Access boundary: projected-but-unconfirmed connection state removes
    // routes from eligibility. A boundary veto is NOT an authorization denial —
    // it makes the route unavailable, so lower-precedence lanes still apply.
    const permitted = input.boundary
      ? filtered.filter((discovery) => {
          const veto = boundaryVetoClass(discovery, input.boundary!, input);
          if (veto === null) return true;
          boundaryVetoed = true;
          if (veto === "revoked") revokedProjectionSeen = true;
          return false;
        })
      : filtered;
    if (permitted.length === 0) continue;

    const best = permitted[0];
    if (
      best.bindingAuthority.tenantId !== input.tenantId ||
      best.bindingAuthority.workspaceId !== input.workspaceId ||
      best.bindingAuthority.id !== best.connectionId
    ) {
      return failure("connection_unavailable", {
        source: provider.source,
        detail: "Resolved binding authority does not match the requested tenant/workspace scope.",
      });
    }

    const authResult = await options.authorizationChecker.check(input.actor, best, input);
    if (!authResult.authorized) {
      return failure("authorization_denied", {
        source: provider.source,
        detail:
          authResult.reason ??
          "Actor is not authorized for this capability. Resolution does not fall through to another provider.",
      });
    }

    return buildEnvelope(best, authResult.grantedScopes ?? [], input);
  }

  if (revokedProjectionSeen) {
    // A revoked/expired/unavailable projection is terminal connection state —
    // not an activation gap. Honest terminal: unavailable.
    return failure("connection_unavailable", {
      detail: `Capability "${input.intent.capabilityId}" has only revoked/unavailable projected connections; no permissible route across sources: ${sorted.map((provider) => provider.source).join(", ")}`,
    });
  }

  const reason: ResolutionFailureReason =
    capabilityFoundInAnySource || boundaryVetoed ? "no_connection" : "no_capability_found";
  return failure(reason, {
    detail:
      reason === "no_connection"
        ? `Capability "${input.intent.capabilityId}" exists but no confirmed connection/route resolved across sources: ${sorted.map((provider) => provider.source).join(", ")}`
        : `No capability found for intent "${input.intent.capabilityId}" across sources: ${sorted.map((provider) => provider.source).join(", ")}`,
  });
}

function failure(
  reason: ResolutionFailureReason,
  extra: { source?: CapabilitySource; detail?: string } = {}
): ResolutionFailure {
  return {
    resolved: false,
    reason,
    terminalState: FAILURE_TERMINAL_STATE[reason],
    source: extra.source,
    detail: extra.detail,
  };
}

const CONFIRMED_PROJECTION_STATUSES = new Set(["active", "connected"]);
/** Terminal lifecycle states — the projection will never become a route. */
const TERMINAL_PROJECTION_STATUSES = new Set(["revoked", "expired", "unavailable"]);

/**
 * Boundary veto classification for one discovery.
 *
 * - Spine-native reads are tenant truth, not external connections: no veto.
 * - Rows visible for the provider/connection where none is confirmed → veto.
 *   Terminal rows (revoked/expired/unavailable) classify "revoked"; anything
 *   else (pending, degraded, unknown) classifies "unconfirmed".
 * - Host routes additionally require a confirmed projection row, and when
 *   covering rows carry per-connection capability projections the resolved
 *   capability must be among them — a capability listed only in the boundary's
 *   hostCapabilities declaration is not runtime-access evidence.
 *
 * Absent rows are NOT a veto: the boundary vetoes what it can see; it never
 * fabricates absence over planes it does not own.
 */
function boundaryVetoClass(
  discovery: SourceDiscovery,
  boundary: ResolutionBoundary,
  input: ResolveCapabilityInput
): "unconfirmed" | "revoked" | null {
  if (discovery.source === "spine-canonical" || discovery.source === "spine-cache") {
    return null;
  }

  const providerKey = (discovery.provider ?? "").trim().toLowerCase();
  const rows = boundary.connectorProjections.filter((row) => {
    if (providerKey && row.providerConfigKey === providerKey) return true;
    if (row.connectionReference && row.connectionReference === discovery.connectionId) return true;
    return Boolean(
      discovery.connectionRef && row.connectionReference === discovery.connectionRef
    );
  });

  const confirmed = rows.filter((row) => CONFIRMED_PROJECTION_STATUSES.has(row.status));
  if (rows.length > 0 && confirmed.length === 0) {
    return rows.some((row) => TERMINAL_PROJECTION_STATUSES.has(row.status))
      ? "revoked"
      : "unconfirmed";
  }

  if (discovery.source === "host") {
    if (boundary.connectorProjections.length > 0 && confirmed.length === 0) {
      return "unconfirmed";
    }
    const covering = confirmed.filter((row) => row.capabilityIds.length > 0);
    if (
      covering.length > 0 &&
      !covering.some((row) => row.capabilityIds.includes(input.intent.capabilityId))
    ) {
      return "unconfirmed";
    }
  }

  return null;
}

function applyRequirements(
  discoveries: SourceDiscovery[],
  requirements?: ResolveCapabilityInput["requirements"]
): SourceDiscovery[] {
  if (!requirements) return discoveries;
  return discoveries.filter(
    (discovery) => !requirements.transport || discovery.transport === requirements.transport
  );
}

function buildEnvelope(
  discovery: SourceDiscovery,
  grantedScopes: readonly string[],
  input: ResolveCapabilityInput
): ResolvedCapabilityEnvelope {
  return {
    source: discovery.source,
    terminalState: SOURCE_TERMINAL_STATE[discovery.source],
    provider: discovery.provider,
    resolved: {
      semanticCapability: discovery.semanticCapability,
      toolCapability: discovery.toolCapability,
      connectionId: discovery.connectionId,
      tenantId: input.tenantId,
      workspaceId: input.workspaceId,
    },
    authority: {
      actorId: input.actor.actorId,
      scopes: grantedScopes,
      binding: discovery.bindingAuthority,
    },
    execution: {
      transport: discovery.transport,
      handlerRef: discovery.handlerRef,
    },
    provenance: {
      resolver: "packages/capability/resolver",
      discoveredAt: new Date().toISOString(),
      source: discovery.source,
    },
  };
}

/** Tests only; production composition must use an enforcing checker. */
export const PERMISSIVE_AUTH: AuthorizationChecker = {
  async check() {
    return { authorized: true, grantedScopes: [] };
  },
};

export function denyForSource(source: CapabilitySource): AuthorizationChecker {
  return {
    async check(_actor, discovery) {
      if (discovery.source === source) {
        return { authorized: false, reason: `Denied for source: ${source}` };
      }
      return { authorized: true, grantedScopes: [] };
    },
  };
}
