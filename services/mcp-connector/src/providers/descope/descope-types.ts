/**
 * Descope MCP Adapter — SpineWorkspace-owned contracts.
 *
 * This module defines the boundary contracts between the Capability Fabric
 * (which selects the route and authorizes the consequence) and the Descope
 * MCP Adapter (which resolves outbound authorization and executes the
 * activated provider route).
 *
 * Canonical law: SpineWorkspace stores the reference. Descope owns
 * authorization state. No access tokens, refresh tokens, or Descope SDK
 * types cross this boundary.
 */

/** Lifecycle of a Customer Zero outbound connection. */
export type ConnectionLifecycle = "discovered" | "authorized" | "activated" | "suspended";

/**
 * Input to connection resolution. The Capability Fabric supplies the
 * already-activated connection identity with authoritative Descope resource
 * IDs. The adapter does not derive external resource identity.
 *
 * Canonical law: External resource identity is authoritative data, not
 * a derived naming convention.
 */
export interface AuthorizationResolutionRequest {
  tenantId: string;
  organizationId: string;
  connectorId: string;
  connectionId: string;
  authorizationRef: string;
  principalId: string;
  /** Authoritative Descope outbound-app ID (NOT derived from provider name). */
  outboundAppId: string;
  /** Authoritative Descope connection ID (NOT derived from connectionId). */
  externalConnectionId: string;
}

/**
 * Output of connection resolution. Contains only the runtime metadata
 * required to invoke the authorized provider route. Tokens are never
 * materialized into SpineWorkspace state.
 */
export interface ResolvedAuthorizationContext {
  tenantId: string;
  organizationId: string;
  connectorId: string;
  connectionId: string;
  authorizationRef: string;
  /** Descope outbound app id the connection resolves to. */
  outboundAppId: string;
  /** Descope connection id (opaque to SpineWorkspace beyond this reference). */
  descopeConnectionId: string;
  /** Resolved provider (github, gmail, google_drive, ...). */
  provider: string;
  lifecycle: ConnectionLifecycle;
  resolvedAt: string;
}

/**
 * An already-resolved and authorized capability execution request. The
 * adapter must not discover capabilities, decide approval, select a
 * connector/provider, or reinterpret governance. It executes the route it
 * receives.
 *
 * Canonical law: Routing selects. Governance authorizes. Hermes coordinates.
 * Adapter executes.
 */
export interface AuthorizedCapabilityInvocation {
  correlationId: string;
  tenantId: string;
  organizationId: string;
  principalId: string;
  /** Distinct from human principal — Hermes receives the authorized plan. */
  capabilityId: string;
  connectionId: string;
  authorizationRef: string;
  activatedManifestVersion: string;
  governanceDecisionId: string;
  executionPlanId: string;
  /** Schema-validated business input from the capability definition. */
  validatedInput: Record<string, unknown>;
  /** Provider operation the activated route resolved to. */
  operation: string;
}

/** Normalized execution result returned to the continuity return path. */
export interface CapabilityExecutionResult {
  correlationId: string;
  executionPlanId: string;
  capabilityId: string;
  connectionId: string;
  provider: string;
  operation: string;
  status: "success" | "failed" | "retriable_error";
  /** Opaque external reference (e.g. provider record id), not a token. */
  externalResultReference?: string;
  startedAt: string;
  completedAt: string;
  retryable: boolean;
  /** Normalized metadata only — no provider tokens, no raw credentials. */
  resultMetadata: Record<string, unknown>;
}

/** Health snapshot of a resolved outbound connection. */
export interface ConnectionHealth {
  connectionId: string;
  lifecycle: ConnectionLifecycle;
  healthy: boolean;
  checkedAt: string;
}
