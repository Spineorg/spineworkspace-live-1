/**
 * Provider dispatch through the MCP Pool governed invocation surface.
 *
 * Selected when the approved execution plan's route is "mcp_pool" — the route
 * is stamped into the immutable plan and covered by its planHash, so the
 * route choice is bound to the human approval.
 *
 * The Pool performs its own capability resolution and governance check
 * (registry.resolveWithGovernance) before reaching the target service, and
 * its /invoke surface is protected by the pool API-key guard. Hermes never
 * sees provider credentials.
 *
 * An invocation response is an executor claim. The Pool currently exposes no
 * separately authorized readback contract, so this adapter cannot certify
 * its own dispatch response as an independently observed business outcome.
 */

import type {
  ObservedEffect,
  ProviderCapabilityAdapter,
  ProviderDispatch,
  ProviderDispatchResult,
} from "@spineworkspace/capability";
import { structuredError } from "@spineworkspace/capability";
import {
  injectTraceContextToHeaders,
  resolveMultiTenantTraceContext,
} from "@spineworkspace/context-contracts";

export interface McpPoolBinding {
  fetch(input: Request): Promise<Response>;
}

interface PoolInvokeEnvelope {
  success: boolean;
  data?: Record<string, unknown>;
  error?: string;
}

export class MCPPoolCapabilityAdapter implements ProviderCapabilityAdapter {
  constructor(
    readonly toolCapabilityId: string,
    private readonly pool: McpPoolBinding,
    private readonly poolApiKey: string
  ) {}

  async dispatch(request: ProviderDispatch): Promise<ProviderDispatchResult> {
    const res = await this.pool.fetch(
      new Request("https://mcp-pool/invoke", {
        method: "POST",
        headers: this.headers(request),
        body: JSON.stringify({
          capability: request.toolCapabilityId,
          args: request.normalizedInput,
          context: {
            tenantId: request.plan.tenantId,
            workspaceId: request.plan.workspaceId,
            actorId: request.plan.actorId,
            userId: request.plan.actorId,
            executionPlanId: request.plan.id,
            idempotencyKey: request.idempotencyKey,
            connectionId: request.connectionId,
          },
        }),
      })
    );

    const body = (await res.json().catch(() => ({}))) as PoolInvokeEnvelope;

    if (!res.ok) {
      const governanceDenied = res.status === 403 || res.status === 401;
      return {
        acknowledged: false,
        error: structuredError(
          governanceDenied ? "pool_governance_denied" : "pool_dispatch_failed",
          body.error ?? `MCP Pool returned ${res.status}`,
          // Pool-side governance refusals are terminal, not transient.
          { retryable: !governanceDenied && res.status >= 500 }
        ),
      };
    }

    if (body.success !== true) {
      return {
        acknowledged: false,
        error: structuredError("pool_invocation_failed", body.error ?? "Pool invocation failed", {
          retryable: false,
        }),
      };
    }

    return {
      acknowledged: true,
      providerReference:
        typeof body.data?.provider_reference === "string"
          ? body.data.provider_reference
          : undefined,
      raw: body.data,
    };
  }

  async observe(
    _request: ProviderDispatch,
    _dispatchResult: ProviderDispatchResult
  ): Promise<readonly ObservedEffect[]> {
    // A field named observed_effects is still part of the dispatch response.
    // Do not let an executor choose its own verification result. Completion
    // requires a separately authorized provider readback/event contract.
    return [];
  }

  private headers(request?: ProviderDispatch): Record<string, string> {
    const headers = new Headers({
      "content-type": "application/json",
      ...(this.poolApiKey ? { authorization: `Bearer ${this.poolApiKey}` } : {}),
    });
    if (request) {
      const traceCtx = resolveMultiTenantTraceContext({
        traceId: request.plan.correlationId,
        tenantId: request.plan.tenantId,
        workspaceId: request.plan.workspaceId,
        principalId: request.plan.actorId,
        connectorId: request.connectionId || request.toolCapabilityId,
        accountId: request.plan.entityId,
      });
      injectTraceContextToHeaders(headers, traceCtx, { asChildSpan: true });
    }
    const result: Record<string, string> = {};
    headers.forEach((val, key) => {
      result[key] = val;
    });
    return result;
  }
}
