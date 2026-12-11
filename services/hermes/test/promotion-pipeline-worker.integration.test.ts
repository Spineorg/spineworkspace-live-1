/**
 * Hermes submitPromotionToPipeline → consolidated Pipeline worker HTTP route.
 */

import { describe, expect, it } from "vitest";

import pipelineWorker from "../../pipeline/src/index";
import {
  buildPromotionQueueMessage,
  submitPromotionToPipeline,
} from "../src/promotion";
import { RecordingQueue, SERVICE_SECRET, TENANT } from "../../conformance/src/lib/chain-harness";
import type { GovernedExecutionResult } from "@spineworkspace/capability";

function sampleResult(): GovernedExecutionResult {
  return {
    executionId: "exe_hermes_pipe",
    plan: {
      id: "plan_hermes_pipe",
      tenantId: TENANT,
      correlationId: "corr_hermes_pipe",
      workspaceId: "wsp_revenue",
      actorId: "act_rep",
      capabilityId: "crm.account.update",
      toolCapabilityId: "salesforce.account.update@3",
      connectionId: "con_sfdc_acme",
      normalizedInput: {},
      idempotencyKey: "idem_hermes_pipe",
      inputHash: "hash",
      createdAt: new Date().toISOString(),
      evidenceContext: [],
    },
    decision: {
      id: "dec_hermes_pipe",
      planId: "plan_hermes_pipe",
      tenantId: TENANT,
      decision: "approved",
      decidedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    },
    dispatch: { acknowledged: true },
    reconciliation: { state: "reconciled", id: "rec_hermes_pipe" },
    promotion: {
      id: "prm_hermes_pipe",
      kind: "execution_outcome",
      planHash: "d".repeat(64),
      approvedBy: "gov",
      reconciliationState: "reconciled",
      promotable: true,
      createdAt: new Date().toISOString(),
      observedEffects: [{ kind: "provider_record", detail: "Status=Active" }],
      chain: {
        correlationId: "corr_hermes_pipe",
        tenantId: TENANT,
        workspaceId: "wsp_revenue",
        actorId: "act_rep",
        workId: "wrk_deal_4711",
        entityId: "ent_account_88",
        capabilityId: "crm.account.update",
        toolCapabilityId: "salesforce.account.update@3",
        connectionId: "con_sfdc_acme",
        executionPlanId: "plan_hermes_pipe",
        governanceDecisionId: "dec_hermes_pipe",
        executionId: "exe_hermes_pipe",
        reconciliationId: "rec_hermes_pipe",
      },
    },
    complete: true,
  } as GovernedExecutionResult;
}

describe("Hermes → Pipeline worker promotion HTTP", () => {
  it("queues execution_outcome via the consolidated Pipeline fetch handler", async () => {
    const queue = new RecordingQueue();
    const pipelineEnv = {
      SERVICE_SECRET,
      PIPELINE_QUEUE: queue,
      CACHE: { delete: async () => {} } as KVNamespace,
    };
    const pipeline = {
      fetch: (request: Request) =>
        pipelineWorker.fetch(request, pipelineEnv as never, {} as ExecutionContext),
    };

    const message = buildPromotionQueueMessage(sampleResult());
    const outcome = await submitPromotionToPipeline(message, {
      PIPELINE: pipeline as Fetcher,
      SERVICE_SECRET,
    });

    expect(outcome.ok).toBe(true);
    expect(queue.messages).toHaveLength(1);
    const queued = queue.messages[0] as { source_type?: string; tenant_id?: string };
    expect(queued.source_type).toBe("execution_outcome");
    expect(queued.tenant_id).toBe(TENANT);
  });
});
