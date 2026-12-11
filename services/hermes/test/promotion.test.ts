import { describe, expect, it, vi } from "vitest";

import type { GovernedExecutionResult } from "@spineworkspace/capability";
import {
  buildPromotionQueueMessage,
  promoteOutcome,
  processPromotionQueueMessage,
  submitPromotionToPipeline,
} from "../src/promotion";
import { SERVICE_SECRET, TENANT } from "./govern-stub";

function sampleResult(promotable = true): GovernedExecutionResult {
  return {
    executionId: "exe_1",
    plan: {
      id: "plan_1",
      tenantId: TENANT,
      correlationId: "corr_1",
      workspaceId: "ws_1",
      actorId: "actor_1",
      capabilityId: "email.send",
      toolCapabilityId: "gmail.email.send@2",
      connectionId: "con_1",
      normalizedInput: {},
      idempotencyKey: "idem_1",
      inputHash: "hash",
      createdAt: new Date().toISOString(),
      evidenceContext: [],
    },
    decision: {
      id: "dec_1",
      planId: "plan_1",
      tenantId: TENANT,
      decision: "approved",
      decidedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
    dispatch: { acknowledged: true },
    reconciliation: { state: "reconciled", id: "rec_1" },
    promotion: {
      id: "prm_1",
      kind: "execution_outcome",
      planHash: "hash",
      approvedBy: "gov",
      reconciliationState: "reconciled",
      promotable,
      createdAt: new Date().toISOString(),
      observedEffects: [],
      chain: {
        correlationId: "corr_1",
        tenantId: TENANT,
        workspaceId: "ws_1",
        actorId: "actor_1",
        capabilityId: "email.send",
        toolCapabilityId: "gmail.email.send@2",
        connectionId: "con_1",
        executionPlanId: "plan_1",
        governanceDecisionId: "dec_1",
        executionId: "exe_1",
        reconciliationId: "rec_1",
      },
    },
    complete: promotable,
  } as unknown as GovernedExecutionResult;
}

describe("Hermes promotion handoff", () => {
  it("queues a retry when Pipeline returns 503", async () => {
    const pipelineFetch = vi.fn(async () => new Response("queue down", { status: 503 }));
    const queueSend = vi.fn(async (_msg: unknown) => undefined);

    await promoteOutcome(sampleResult(), {
      PIPELINE: { fetch: pipelineFetch } as unknown as Fetcher,
      OUTCOMES_QUEUE: { send: queueSend } as unknown as Queue,
      SERVICE_SECRET,
    });

    expect(pipelineFetch).toHaveBeenCalledOnce();
    expect(queueSend).toHaveBeenCalledOnce();
    const queued = queueSend.mock.calls[0]?.[0] as { tenant_id: string };
    expect(queued.tenant_id).toBe(TENANT);
  });

  it("records a permanent refusal without requeueing", async () => {
    const message = buildPromotionQueueMessage(sampleResult());
    const pipelineFetch = vi.fn(async () =>
      new Response(JSON.stringify({ promoted: false, reason: "not_reconciled" }), { status: 409 })
    );
    const queueSend = vi.fn(async (_msg: unknown) => undefined);
    const metaPut = vi.fn(async () => undefined);

    const disposition = await processPromotionQueueMessage(message, {
      PIPELINE: { fetch: pipelineFetch } as unknown as Fetcher,
      OUTCOMES_QUEUE: { send: queueSend } as unknown as Queue,
      EXECUTION_META: { put: metaPut } as unknown as KVNamespace,
      SERVICE_SECRET,
    });

    expect(disposition).toBe("acked");
    expect(queueSend).not.toHaveBeenCalled();
    expect(metaPut).toHaveBeenCalledOnce();
  });

  it("accepts a 202 queued response from Pipeline", async () => {
    const message = buildPromotionQueueMessage(sampleResult());
    const outcome = await submitPromotionToPipeline(message, {
      PIPELINE: {
        fetch: vi.fn(async () => new Response(JSON.stringify({ queued: true }), { status: 202 })),
      } as unknown as Fetcher,
      SERVICE_SECRET,
    });

    expect(outcome.ok).toBe(true);
  });

  it("skips promotion when the outcome is not promotable", async () => {
    const pipelineFetch = vi.fn(async () => new Response("ok", { status: 202 }));
    await promoteOutcome(sampleResult(false), {
      PIPELINE: { fetch: pipelineFetch } as unknown as Fetcher,
      SERVICE_SECRET,
    });
    expect(pipelineFetch).not.toHaveBeenCalled();
  });
});
