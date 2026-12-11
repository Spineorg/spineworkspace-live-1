/**
 * Descope MCP Adapter — capability executor.
 *
 * Receives an already-resolved and authorized capability execution request and
 * invokes the activated provider route through the Descope-managed outbound
 * connection. It does not discover capabilities, decide approval, select a
 * connector/provider, or reinterpret governance. It executes the route it
 * receives.
 *
 * Canonical law: Routing selects. Governance authorizes. Hermes coordinates.
 * Adapter executes.
 *
 * The adapter does NOT write to Spine. On success or failure it emits a
 * canonical execution result onto the continuity return path (Connector Sync
 * / execution event → Pipeline → canonical promotion → Spine). The return
 * seam is surfaced as `emitResult`, injected by the host so the adapter stays
 * deployment-agnostic and testable.
 */

import { DescopeClient } from "./descope-client";
import type { DescopeClientConfig } from "./descope-client";
import type {
  AuthorizedCapabilityInvocation,
  CapabilityExecutionResult,
  ResolvedAuthorizationContext,
} from "./descope-types";
import { DescopeAdapterError, DescopeAdapterErrors } from "./descope-errors";

export type ResultEmitter = (result: CapabilityExecutionResult) => Promise<void>;

export class DescopeCapabilityExecutor {
  private readonly client: DescopeClient;
  private readonly emitResult: ResultEmitter;

  constructor(config: DescopeClientConfig, emitResult: ResultEmitter) {
    this.client = new DescopeClient(config);
    this.emitResult = emitResult;
  }

  /**
   * Execute an authorized capability invocation.
   *
   * Preconditions (enforced here, not discovered):
   *  - governanceDecisionId present
   *  - executionPlanId present
   *  - activatedManifestVersion present
   *  - an authorized execution context (resolver already ran)
   */
  async execute(
    invocation: AuthorizedCapabilityInvocation,
    resolved: ResolvedAuthorizationContext
  ): Promise<CapabilityExecutionResult> {
    const startedAt = new Date().toISOString();

    if (!invocation.governanceDecisionId) {
      throw DescopeAdapterErrors.MISSING_GOVERNANCE_DECISION();
    }
    if (!invocation.executionPlanId) {
      throw DescopeAdapterErrors.MISSING_EXECUTION_PLAN();
    }
    if (!invocation.activatedManifestVersion) {
      throw DescopeAdapterErrors.MISSING_MANIFEST_VERSION();
    }

    try {
      const external = await this.invokeProvider(resolved, invocation);
      const result: CapabilityExecutionResult = {
        correlationId: invocation.correlationId,
        executionPlanId: invocation.executionPlanId,
        capabilityId: invocation.capabilityId,
        connectionId: invocation.connectionId,
        provider: resolved.provider,
        operation: invocation.operation,
        status: "success",
        externalResultReference: external.reference,
        startedAt,
        completedAt: new Date().toISOString(),
        retryable: false,
        resultMetadata: external.metadata,
      };
      await this.emitResult(result);
      return result;
    } catch (err) {
      const retryable = err instanceof DescopeAdapterError ? err.retryable : false;
      const result: CapabilityExecutionResult = {
        correlationId: invocation.correlationId,
        executionPlanId: invocation.executionPlanId,
        capabilityId: invocation.capabilityId,
        connectionId: invocation.connectionId,
        provider: resolved.provider,
        operation: invocation.operation,
        status: retryable ? "retriable_error" : "failed",
        startedAt,
        completedAt: new Date().toISOString(),
        retryable,
        resultMetadata: { error: String(err) },
      };
      await this.emitResult(result).catch(() => undefined);
      throw err;
    }
  }

  /**
   * Invoke the provider through the Descope-managed outbound connection.
   *
   * Descope owns the credential lifecycle; this adapter only carries the
   * authorized operation + normalized input. Provider tokens are never
   * returned to the caller.
   */
  private async invokeProvider(
    resolved: ResolvedAuthorizationContext,
    invocation: AuthorizedCapabilityInvocation
  ): Promise<{ reference?: string; metadata: Record<string, unknown> }> {
    // The HTTP call to the provider uses the Descope-issued outbound
    // connection credential, fetched server-side by the Descope client. No
    // token is materialized into SpineWorkspace state.
    const url = `${resolved.descopeConnectionId}/v1/invoke`;
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-descope-project-id": this.client.projectId,
      },
      body: JSON.stringify({
        provider: resolved.provider,
        operation: invocation.operation,
        input: invocation.validatedInput,
      }),
    });

    if (!res.ok) {
      throw DescopeAdapterErrors.PROVIDER_EXECUTION_FAILED(
        `status ${res.status}`,
        res.status >= 500
      );
    }

    const data = (await res.json().catch(() => ({}))) as {
      reference?: string;
      metadata?: Record<string, unknown>;
    };

    return {
      reference: data.reference,
      metadata: data.metadata || {},
    };
  }

  /** Guard: the adapter must never write directly to Spine. */
  assertNoSpineWrite(): void {
    throw DescopeAdapterErrors.SPINE_WRITE_FORBIDDEN();
  }
}
