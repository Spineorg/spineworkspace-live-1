import type {
  Connection,
  ConnectionBinding,
  ConnectionBindingAuthorizationStatus,
  ConnectionBindingHealth,
  ConnectionStatus,
} from "./contracts";

/**
 * The non-secret authority projection Governance needs after resolution.
 *
 * Operational `Connection` and federated `ConnectionBinding` are deliberately
 * distinct lifecycle models. This union preserves that distinction instead of
 * coercing one into the other while still giving Governance one structural
 * input for tenant/workspace/scope and usability checks.
 */
export type ExecutionBindingAuthority =
  | OperationalConnectionAuthority
  | HostConnectionBindingAuthority
  | SpineNativeAuthority;

export interface OperationalConnectionAuthority {
  readonly kind: "operational_connection";
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly grantedScopes: readonly string[];
  readonly status: ConnectionStatus;
}

export interface HostConnectionBindingAuthority {
  readonly kind: "host_binding";
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly grantedScopes: readonly string[];
  readonly authorizationStatus: ConnectionBindingAuthorizationStatus;
  readonly health: ConnectionBindingHealth;
  readonly expiresAt?: string;
}

/**
 * Spine-native read authority. There is no external connection or credential:
 * the tenant's own canonical Spine plane (or a materialized cache of it) is
 * the authority. `plane` keeps the two explicit — canonical is current truth;
 * cache is a freshness-bounded projection of it.
 */
export interface SpineNativeAuthority {
  readonly kind: "spine_native";
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly grantedScopes: readonly string[];
  readonly plane: "canonical" | "cache";
  /** Materialization timestamp for cache planes; absent for canonical truth. */
  readonly asOf?: string;
}

export function bindingAuthorityFromConnection(
  connection: Connection
): OperationalConnectionAuthority {
  return Object.freeze({
    kind: "operational_connection",
    id: connection.id,
    tenantId: connection.tenantId,
    workspaceId: connection.workspaceId,
    grantedScopes: Object.freeze([...connection.grantedScopes]),
    status: connection.status,
  });
}

export function bindingAuthorityFromHostBinding(
  binding: ConnectionBinding
): HostConnectionBindingAuthority {
  return Object.freeze({
    kind: "host_binding",
    id: binding.id,
    tenantId: binding.tenantId,
    workspaceId: binding.workspaceId,
    grantedScopes: Object.freeze([...binding.grantedScopes]),
    authorizationStatus: binding.authorizationStatus,
    health: binding.health,
    expiresAt: binding.expiresAt,
  });
}

export function bindingAuthorityFromSpineNative(input: {
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly grantedScopes: readonly string[];
  readonly plane: "canonical" | "cache";
  readonly asOf?: string;
}): SpineNativeAuthority {
  return Object.freeze({
    kind: "spine_native",
    id: input.id,
    tenantId: input.tenantId,
    workspaceId: input.workspaceId,
    grantedScopes: Object.freeze([...input.grantedScopes]),
    plane: input.plane,
    asOf: input.asOf,
  });
}

/**
 * Fail-closed usability check. This does not make a governance decision; it
 * only answers whether the already-selected execution binding remains eligible
 * to be evaluated.
 */
export function bindingAuthorityIsUsable(
  authority: ExecutionBindingAuthority,
  now: Date = new Date()
): boolean {
  if (authority.kind === "spine_native") {
    // Eligibility was proven when the read plane answered; freshness is gated
    // at the source provider, not here.
    return true;
  }

  if (authority.kind === "operational_connection") {
    return authority.status === "healthy";
  }

  if (authority.authorizationStatus !== "active" || authority.health !== "healthy") {
    return false;
  }
  if (authority.expiresAt !== undefined && (!Number.isFinite(Date.parse(authority.expiresAt)) || Date.parse(authority.expiresAt) <= now.getTime())) {
    return false;
  }
  return true;
}

/** Stable reason code for Governance when the selected binding is unusable. */
export function bindingAuthorityFailureCode(
  authority: ExecutionBindingAuthority,
  now: Date = new Date()
): string | null {
  if (authority.kind === "spine_native") {
    return null;
  }

  if (authority.kind === "operational_connection") {
    return authority.status === "healthy" ? null : `connection_${authority.status}`;
  }

  if (authority.authorizationStatus !== "active") {
    return `host_authorization_${authority.authorizationStatus}`;
  }
  if (authority.health !== "healthy") {
    return `host_binding_${authority.health}`;
  }
  if (authority.expiresAt !== undefined && (!Number.isFinite(Date.parse(authority.expiresAt)) || Date.parse(authority.expiresAt) <= now.getTime())) {
    return "host_authorization_expired";
  }
  return null;
}
