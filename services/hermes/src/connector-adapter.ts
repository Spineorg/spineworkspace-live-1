/**
 * Provider dispatch through the Connector service.
 *
 * Hermes contains no provider-specific logic. It forwards the tool capability
 * id, the tenant connection id and the operation; the Connector service owns
 * credentials and provider protocols. Hermes never sees a credential.
 *
 * `observe` reads provider reality back so that reconciliation has something
 * other than an HTTP status code to judge.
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

export interface ConnectorBinding {
  fetch(input: Request): Promise<Response>;
}

interface DispatchResponseBody {
  acknowledged?: boolean;
  provider_reference?: string;
  raw?: Record<string, unknown>;
  error?: { code?: string; message?: string; retryable?: boolean };
}

interface ObserveResponseBody {
  observed_effects?: ObservedEffect[];
}

export class ConnectorCapabilityAdapter implements ProviderCapabilityAdapter {
  constructor(
    readonly toolCapabilityId: string,
    private readonly connector: ConnectorBinding,
    private readonly serviceSecret: string
  ) {}

  async dispatch(request: ProviderDispatch): Promise<ProviderDispatchResult> {
    const res = await this.connector.fetch(
      new Request("https://connector/internal/capability/dispatch", {
        method: "POST",
        headers: this.headers(request),
        body: JSON.stringify({
          tool_capability_id: request.toolCapabilityId,
          connection_id: request.connectionId,
          idempotency_key: request.idempotencyKey,
          input: request.normalizedInput,
          execution_plan_id: request.plan.id,
        }),
      })
    );

    const body = (await res.json().catch(() => ({}))) as DispatchResponseBody;

    if (!res.ok) {
      return {
        acknowledged: false,
        error: structuredError(
          body.error?.code ?? "connector_dispatch_failed",
          body.error?.message ?? `Connector returned ${res.status}`,
          { retryable: res.status >= 500 }
        ),
      };
    }

    if (body.error) {
      return {
        acknowledged: false,
        error: structuredError(
          body.error.code ?? "provider_rejected",
          body.error.message ?? "Provider rejected the request",
          { retryable: body.error.retryable ?? false }
        ),
      };
    }

    return {
      acknowledged: body.acknowledged === true,
      providerReference: body.provider_reference,
      raw: body.raw,
    };
  }

  async observe(
    request: ProviderDispatch,
    dispatchResult: ProviderDispatchResult
  ): Promise<readonly ObservedEffect[]> {
    const res = await this.connector.fetch(
      new Request("https://connector/internal/capability/observe", {
        method: "POST",
        headers: this.headers(request),
        body: JSON.stringify({
          tool_capability_id: request.toolCapabilityId,
          connection_id: request.connectionId,
          provider_reference: dispatchResult.providerReference,
          idempotency_key: request.idempotencyKey,
          expected_effects: request.plan.expectedEffects,
        }),
      })
    );

    // An observation we could not make is an empty observation, never an
    // assumed effect. Reconciliation then refuses to report completion.
    if (!res.ok) return [];

    const body = (await res.json().catch(() => ({}))) as ObserveResponseBody;
    return Array.isArray(body.observed_effects) ? body.observed_effects : [];
  }

  private headers(request: ProviderDispatch): Record<string, string> {
    const headers = new Headers({
      "content-type": "application/json",
      "x-service-secret": this.serviceSecret,
      "x-tenant-id": request.plan.tenantId,
      "x-workspace-id": request.plan.workspaceId,
      "x-actor-id": request.plan.actorId,
      "x-correlation-id": request.plan.correlationId,
      "x-execution-plan-id": request.plan.id,
      "x-idempotency-key": request.idempotencyKey,
    });

    const traceCtx = resolveMultiTenantTraceContext({
      traceId: request.plan.correlationId,
      tenantId: request.plan.tenantId,
      workspaceId: request.plan.workspaceId,
      principalId: request.plan.actorId,
      connectorId: request.connectionId || request.toolCapabilityId,
      accountId: request.plan.entityId,
    });
    injectTraceContextToHeaders(headers, traceCtx, { asChildSpan: true });

    const result: Record<string, string> = {};
    headers.forEach((val, key) => {
      result[key] = val;
    });
    return result;
  }
}
