import { describe, expect, it } from "vitest";

import {
  promoteExecutionOutcome,
  type PromotionEnv,
  type PromotionEnvelopeInput,
} from "../src/promotion/execution-outcome";

function chain() {
  return {
    correlationId: "cor_1",
    tenantId: "ten_acme",
    workspaceId: "wsp_revenue",
    actorId: "act_rep",
    workId: "wrk_deal_4711",
    entityId: "ent_account_88",
    capabilityId: "email.send",
    toolCapabilityId: "gmail.email.send@2",
    connectionId: "con_gmail_acme",
    executionPlanId: "xpl_1",
    governanceDecisionId: "gdc_1",
    executionId: "exe_1",
    reconciliationId: "rec_1",
  };
}

function envelope(overrides: Partial<PromotionEnvelopeInput> = {}): PromotionEnvelopeInput {
  return {
    id: "prm_1",
    kind: "execution_outcome",
    planHash: "a".repeat(64),
    approvedBy: "act_manager",
    reconciliationState: "reconciled",
    promotable: true,
    chain: chain(),
    observedEffects: [],
    ...overrides,
  };
}

function testEnv() {
  const sent: unknown[] = [];
  const deleted: string[] = [];
  const env: PromotionEnv = {
    PIPELINE_QUEUE: {
      send: async (message: unknown) => {
        sent.push(message);
      },
    } as unknown as Queue,
    CACHE: {
      delete: async (key: string) => {
        deleted.push(key);
      },
    } as unknown as KVNamespace,
  };
  return { env, sent, deleted };
}

describe("execution outcome promotion", () => {
  it("queues a reconciled outcome and invalidates its projections", async () => {
    const { env, sent, deleted } = testEnv();

    const result = await promoteExecutionOutcome(
      envelope(),
      ["projection:ten_acme:work:wrk_deal_4711", "projection:ten_acme:entity:ent_account_88"],
      env
    );

    expect(result.status).toBe("queued");
    expect(sent).toHaveLength(1);
    expect(deleted).toHaveLength(2);
  });

  it("refuses an outcome that did not reconcile", async () => {
    const { env, sent } = testEnv();

    const result = await promoteExecutionOutcome(
      envelope({ promotable: false, reconciliationState: "reconciliation_failed" }),
      [],
      env
    );

    expect(result.status).toBe("refused");
    if (result.status !== "refused") return;
    expect(result.reason).toBe("not_reconciled");
    expect(sent).toHaveLength(0);
  });

  it("refuses an outcome with an incomplete evidence chain", async () => {
    const { env, sent } = testEnv();
    const broken = envelope();
    delete broken.chain?.governanceDecisionId;

    const result = await promoteExecutionOutcome(broken, [], env);

    expect(result.status).toBe("refused");
    if (result.status !== "refused") return;
    expect(result.reason).toBe("incomplete_evidence_chain");
    expect(sent).toHaveLength(0);
  });

  it("refuses an outcome with no plan hash to tie it to an approved plan", async () => {
    const { env } = testEnv();
    const result = await promoteExecutionOutcome(envelope({ planHash: undefined }), [], env);

    expect(result.status).toBe("refused");
    if (result.status !== "refused") return;
    expect(result.reason).toBe("missing_plan_hash");
  });

  it("refuses rather than dropping the outcome when the queue is unavailable", async () => {
    const result = await promoteExecutionOutcome(envelope(), [], {});

    expect(result.status).toBe("refused");
    if (result.status !== "refused") return;
    expect(result.reason).toBe("pipeline_queue_unavailable");
  });
});
