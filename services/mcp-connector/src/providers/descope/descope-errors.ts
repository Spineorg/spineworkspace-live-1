/**
 * Descope MCP Adapter — error contract.
 *
 * Adapter-local errors. None leak provider tokens or Descope credentials.
 */

export class DescopeAdapterError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number = 400,
    public readonly retryable: boolean = false
  ) {
    super(message);
    this.name = "DescopeAdapterError";
  }
}

export const DescopeAdapterErrors = {
  MISSING_AUTHORIZATION_REF: () =>
    new DescopeAdapterError(
      "missing_authorization_ref",
      "authorizationRef is required to resolve a Descope outbound connection.",
      400
    ),

  UNKNOWN_CONNECTION: (ref: string) =>
    new DescopeAdapterError(
      "unknown_descope_connection",
      `No Descope outbound connection resolves to authorizationRef: ${ref}.`,
      404
    ),

  INACTIVE_CONNECTION: (lifecycle: string) =>
    new DescopeAdapterError(
      "inactive_connection",
      `Descope outbound connection is not activated (lifecycle=${lifecycle}).`,
      409
    ),

  MISSING_GOVERNANCE_DECISION: () =>
    new DescopeAdapterError(
      "missing_governance_decision",
      "Capability invocation requires an authorized governance decision id.",
      403
    ),

  MISSING_EXECUTION_PLAN: () =>
    new DescopeAdapterError(
      "missing_execution_plan",
      "Capability invocation requires an execution plan id.",
      400
    ),

  MISSING_MANIFEST_VERSION: () =>
    new DescopeAdapterError(
      "missing_manifest_version",
      "Capability invocation requires an activated manifest version.",
      400
    ),

  UNAUTHORIZED_EXECUTION_CONTEXT: () =>
    new DescopeAdapterError(
      "unauthorized_execution_context",
      "Capability invocation requires an authorized execution context.",
      403
    ),

  SPINE_WRITE_FORBIDDEN: () =>
    new DescopeAdapterError(
      "spine_write_forbidden",
      "Descope adapter must not write directly to Spine.",
      500
    ),

  DESCOPE_UNREACHABLE: (detail: string) =>
    new DescopeAdapterError(
      "descope_unreachable",
      `Descope authorization service unavailable: ${detail}`,
      502,
      true
    ),

  PROVIDER_EXECUTION_FAILED: (detail: string, retryable: boolean) =>
    new DescopeAdapterError(
      "provider_execution_failed",
      `Provider execution failed: ${detail}`,
      retryable ? 502 : 500,
      retryable
    ),
} as const;
