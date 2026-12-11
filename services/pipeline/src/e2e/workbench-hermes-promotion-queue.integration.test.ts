/**
 * Hermes promotion envelope → PIPELINE_QUEUE → normalizer queue consumer.
 * Proves the Pipeline worker consumes Workbench-shaped execution_outcome messages
 * (not only direct handleExecutionOutcome calls from gateway tests).
 */

import { describe, expect, it, vi } from "vitest";

import pipelineWorker from "../index";
import normalizerWorker, { type PipelineMessage } from "../normalizer/index";
import {
  promoteExecutionOutcome,
  type PromotionEnvelopeInput,
} from "../promotion/execution-outcome";

const PIPELINE_SERVICE_SECRET = "test-service-secret-wb-promo";

const continuityWrite = vi.fn().mockResolvedValue({ success: true, run_id: "run-queue-e2e" });

vi.mock("@neondatabase/serverless", () => ({
  neon: () => vi.fn().mockResolvedValue([]),
}));

vi.mock("../canonical/work-continuity-writer", () => ({
  ContinuityRunCanonicalWriter: class {
    write = continuityWrite;
  },
}));

function workbenchShapedEnvelope(): PromotionEnvelopeInput {
  const planHash = "c".repeat(64);
  return {
    id: "prm_wb_queue_e2e",
    kind: "execution_outcome",
    planHash,
    approvedBy: "act_manager",
    reconciliationState: "reconciled",
    promotable: true,
    observedEffects: [{ kind: "provider_record", detail: "crm.account.update" }],
    chain: {
      correlationId: "wcp-queue-consumer",
      tenantId: "tenant-a",
      workspaceId: "wsp_tenant-a",
      actorId: "user_manager",
      workId: "wrk_sf_account",
      entityId: "001XX000004DHPo",
      capabilityId: "crm.account.update",
      toolCapabilityId: "salesforce.account.update@1",
      connectionId: "con_sfdc_tenant_a",
      executionPlanId: "xpl_wb_1",
      governanceDecisionId: "gdc_wb_1",
      executionId: "exe_wb_1",
      reconciliationId: "rec_wb_1",
    },
  };
}

function noopD1() {
  return {
    prepare(_sql: string) {
      const api = {
        bind(..._args: unknown[]) {
          return api;
        },
        async run() {
          return { success: true, meta: {} };
        },
        async first() {
          return null;
        },
        async all() {
          return { results: [], success: true, meta: {} };
        },
      };
      return api;
    },
  } as unknown as D1Database;
}

describe("Workbench-shaped Hermes promotion → queue consumer", () => {
  it("queues via promoteExecutionOutcome then ContinuityRun write on queue drain", async () => {
    continuityWrite.mockClear();
    const sent: unknown[] = [];
    const queueEnv = {
      PIPELINE_QUEUE: {
        send: async (message: unknown) => {
          sent.push(message);
        },
      } as unknown as Queue,
      CACHE: { delete: async () => {} } as unknown as KVNamespace,
    };

    const promoteResult = await promoteExecutionOutcome(
      workbenchShapedEnvelope(),
      ["projection:tenant-a:work:wrk_sf_account"],
      queueEnv
    );
    expect(promoteResult.status).toBe("queued");
    expect(sent).toHaveLength(1);

    const body = sent[0] as {
      source_type: string;
      tenant_id: string;
      payload: { plan_hash: string; chain: { correlationId: string } };
    };
    expect(body.source_type).toBe("execution_outcome");
    expect(body.tenant_id).toBe("tenant-a");
    expect(body.payload.plan_hash).toBe("c".repeat(64));
    expect(body.payload.chain.correlationId).toBe("wcp-queue-consumer");

    let acked = false;
    const batch = {
      messages: [
        {
          body,
          ack() {
            acked = true;
          },
          retry: () => {},
        },
      ],
    } as unknown as MessageBatch<PipelineMessage>;

    await normalizerWorker.queue(batch, {
      D1: noopD1(),
      DATABASE_URL: "postgres://test/local",
      PIPELINE_QUEUE: queueEnv.PIPELINE_QUEUE,
      DLQ_QUEUE: { send: async () => {} } as unknown as Queue,
      KNOWLEDGE_QUEUE: { send: async () => {} } as unknown as Queue,
      ACCELERATOR_QUEUE: { send: async () => {} } as unknown as Queue,
      INTELLIGENCE_QUEUE: { send: async () => {} } as unknown as Queue,
    } as never);

    expect(acked).toBe(true);
    expect(continuityWrite).toHaveBeenCalledTimes(1);
    const writeInput = continuityWrite.mock.calls[0]?.[0] as {
      intent_source?: string;
      correlation_id?: string;
      tenant_id?: string;
    };
    expect(writeInput.intent_source).toBe("hermes-execution-outcome");
    expect(writeInput.correlation_id).toBe("wcp-queue-consumer");
    expect(writeInput.tenant_id).toBe("tenant-a");
  });

  it("accepts Workbench-shaped envelope via Pipeline HTTP promotion route", async () => {
    continuityWrite.mockClear();
    const sent: unknown[] = [];
    const env = {
      SERVICE_SECRET: PIPELINE_SERVICE_SECRET,
      PIPELINE_QUEUE: {
        send: async (message: unknown) => {
          sent.push(message);
        },
      } as unknown as Queue,
      CACHE: { delete: async () => {} } as unknown as KVNamespace,
    };

    const res = await pipelineWorker.fetch(
      new Request("https://pipeline/v1/promotion/execution-outcome", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-service-secret": PIPELINE_SERVICE_SECRET,
          "x-tenant-id": "tenant-a",
        },
        body: JSON.stringify({
          envelope: workbenchShapedEnvelope(),
          projection_invalidation_keys: ["projection:tenant-a:work:wrk_sf_account"],
        }),
      }),
      env as never,
      {} as ExecutionContext
    );
    expect(res.status).toBe(202);
    expect(sent).toHaveLength(1);

    let acked = false;
    await normalizerWorker.queue(
      {
        messages: [
          {
            body: sent[0],
            ack() {
              acked = true;
            },
            retry: () => {},
          },
        ],
      } as never,
      {
        D1: noopD1(),
        DATABASE_URL: "postgres://test/local",
        PIPELINE_QUEUE: env.PIPELINE_QUEUE,
        DLQ_QUEUE: { send: async () => {} } as unknown as Queue,
        KNOWLEDGE_QUEUE: { send: async () => {} } as unknown as Queue,
        ACCELERATOR_QUEUE: { send: async () => {} } as unknown as Queue,
        INTELLIGENCE_QUEUE: { send: async () => {} } as unknown as Queue,
      } as never
    );
    expect(acked).toBe(true);
    expect(continuityWrite).toHaveBeenCalledTimes(1);
  });
});
