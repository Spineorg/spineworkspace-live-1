import {
  projectionInvalidationKeys,
  type GovernedExecutionResult,
} from "@spineworkspace/capability";

export interface PromotionEnv {
  PIPELINE?: Fetcher;
  OUTCOMES_QUEUE?: Queue;
  EXECUTION_META?: KVNamespace;
  SERVICE_SECRET?: string;
}

export interface PromotionQueueMessage {
  kind: "execution_outcome_promotion";
  attempt: number;
  tenant_id: string;
  correlation_id: string;
  envelope: GovernedExecutionResult["promotion"];
  projection_invalidation_keys: string[];
}

export const MAX_PROMOTION_ATTEMPTS = 5;

const RETRYABLE_STATUSES = new Set([408, 425, 429, 500, 502, 503, 504]);

export function buildPromotionQueueMessage(
  result: GovernedExecutionResult,
  attempt = 0
): PromotionQueueMessage {
  return {
    kind: "execution_outcome_promotion",
    attempt,
    tenant_id: result.plan.tenantId,
    correlation_id: result.plan.correlationId,
    envelope: result.promotion,
    projection_invalidation_keys: [...projectionInvalidationKeys(result.promotion)],
  };
}

export type PromotionSubmitResult =
  | { ok: true }
  | { ok: false; retryable: boolean; status?: number; reason: string };

export async function submitPromotionToPipeline(
  message: PromotionQueueMessage,
  env: PromotionEnv
): Promise<PromotionSubmitResult> {
  if (!env.PIPELINE) {
    return { ok: false, retryable: true, reason: "pipeline_unbound" };
  }

  let response: Response;
  try {
    response = await env.PIPELINE.fetch(
      new Request("https://pipeline/v1/promotion/execution-outcome", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-tenant-id": message.tenant_id,
          "x-correlation-id": message.correlation_id,
          ...(env.SERVICE_SECRET ? { "x-service-secret": env.SERVICE_SECRET } : {}),
        },
        body: JSON.stringify({
          envelope: message.envelope,
          projection_invalidation_keys: message.projection_invalidation_keys,
        }),
      })
    );
  } catch (error) {
    const reason = error instanceof Error ? error.message : "pipeline_fetch_failed";
    return { ok: false, retryable: true, reason };
  }

  if (response.ok) {
    return { ok: true };
  }

  const retryable = RETRYABLE_STATUSES.has(response.status);
  const body = await response.text().catch(() => "");
  return {
    ok: false,
    retryable,
    status: response.status,
    reason: body.slice(0, 500) || `pipeline_promotion_http_${response.status}`,
  };
}

export async function recordPromotionFailure(
  message: PromotionQueueMessage,
  detail: { status?: number; reason: string },
  env: PromotionEnv
): Promise<void> {
  if (!env.EXECUTION_META) return;

  const key = `promotion:failed:${message.tenant_id}:${message.correlation_id}:${message.attempt}`;
  await env.EXECUTION_META.put(
    key,
    JSON.stringify({
      ...detail,
      attempt: message.attempt,
      recorded_at: new Date().toISOString(),
    }),
    { expirationTtl: 86_400 * 7 }
  );
}

export async function recordContextInvalidationReceipt(
  tenantId: string,
  correlationId: string,
  invalidationKeys: string[],
  env: PromotionEnv
): Promise<{ tenantId: string; correlationId: string; invalidationKeys: string[]; invalidatedAt: string }> {
  const receipt = {
    tenantId,
    correlationId,
    invalidationKeys,
    invalidatedAt: new Date().toISOString(),
  };
  if (env.EXECUTION_META && invalidationKeys.length > 0) {
    const key = `invalidation:receipt:${tenantId}:${correlationId}`;
    await env.EXECUTION_META.put(key, JSON.stringify(receipt), {
      expirationTtl: 86_400 * 7,
    });
  }
  return receipt;
}

/** Promotion Law: reconciled outcomes are handed to the Pipeline, not written to Spine here. */
export async function promoteOutcome(
  result: GovernedExecutionResult,
  env: PromotionEnv
): Promise<void> {
  if (!env.PIPELINE) return;
  if (!result.promotion.promotable) return;

  const message = buildPromotionQueueMessage(result);
  const outcome = await submitPromotionToPipeline(message, env);

  if (outcome.ok) {
    await recordContextInvalidationReceipt(
      message.tenant_id,
      message.correlation_id,
      message.projection_invalidation_keys,
      env
    );
    return;
  }

  if (outcome.retryable) {
    if (env.OUTCOMES_QUEUE) {
      await env.OUTCOMES_QUEUE.send(message);
      return;
    }
    console.error(
      `[Hermes] promotion retryable but OUTCOMES_QUEUE unbound: tenant=${message.tenant_id} correlation=${message.correlation_id} reason=${outcome.reason}`
    );
    await recordPromotionFailure(message, { status: outcome.status, reason: outcome.reason }, env);
    return;
  }

  console.warn(
    `[Hermes] promotion refused: tenant=${message.tenant_id} correlation=${message.correlation_id} status=${outcome.status ?? "n/a"} reason=${outcome.reason}`
  );
  await recordPromotionFailure(message, { status: outcome.status, reason: outcome.reason }, env);
}

export async function processPromotionQueueMessage(
  message: PromotionQueueMessage,
  env: PromotionEnv
): Promise<"acked" | "requeued"> {
  const outcome = await submitPromotionToPipeline(message, env);
  if (outcome.ok) return "acked";

  if (outcome.retryable && message.attempt + 1 < MAX_PROMOTION_ATTEMPTS && env.OUTCOMES_QUEUE) {
    await env.OUTCOMES_QUEUE.send({ ...message, attempt: message.attempt + 1 });
    return "requeued";
  }

  await recordPromotionFailure(message, { status: outcome.status, reason: outcome.reason }, env);
  return "acked";
}
