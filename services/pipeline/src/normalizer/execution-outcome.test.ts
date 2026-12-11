import { describe, it, expect } from "vitest";
import { handleExecutionOutcome } from "./index";

function makeQuarantineDb(captured: { sql: string; params: unknown[] }[]) {
  return {
    prepare(sql: string) {
      let params: unknown[] = [];
      const api: any = {
        bind(...args: unknown[]) {
          params = args;
          return api;
        },
        async run() {
          captured.push({ sql, params });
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

function outcomeMessage(overrides: Record<string, any> = {}): any {
  return {
    stage: "normalize",
    tenant_id: "tenant-a",
    source: "hermes",
    source_type: "execution_outcome",
    payload: {
      promotion_id: "prm-1",
      plan_hash: "plan-hash-1",
      reconciliation_state: "reconciled",
      observed_effects: [{ effect: "crm.stage=Negotiation" }],
      chain: {
        correlationId: "corr-1",
        tenantId: "tenant-a",
        workspaceId: "ws-1",
        actorId: "user-1",
        workId: "work-1",
        capabilityId: "crm.opportunity.update",
        toolCapabilityId: "crm.opportunity.update",
        connectionId: "conn-1",
        executionPlanId: "plan-1",
        governanceDecisionId: "gov-1",
        executionId: "exec-1",
        reconciliationId: "rec-1",
      },
      ...overrides.payload,
    },
    metadata: { trace_id: "corr-1", attempt: 0, received_at: new Date().toISOString() },
    ...overrides.message,
  };
}

describe("handleExecutionOutcome — verified closure gate", () => {
  it("quarantines an envelope with no observed effects — ack alone is not truth", async () => {
    const captured: { sql: string; params: unknown[] }[] = [];
    const env = { D1: makeQuarantineDb(captured) } as any;

    await handleExecutionOutcome(
      outcomeMessage({ payload: { observed_effects: [] } }),
      env
    );

    expect(captured).toHaveLength(1);
    expect(captured[0].sql).toContain("pipeline_quarantine");
    // bind order: id, tenant_id, provider, entity_type, source_id, stage, reason_code, reason_detail, ...
    expect(captured[0].params[6]).toBe("promotion_envelope_invalid");
    expect(String(captured[0].params[7])).toContain("observed_effects");
  });

  it("quarantines a tenant-mismatched envelope", async () => {
    const captured: { sql: string; params: unknown[] }[] = [];
    const env = { D1: makeQuarantineDb(captured) } as any;
    const msg = outcomeMessage();
    msg.payload.chain.tenantId = "tenant-evil";

    await handleExecutionOutcome(msg, env);

    expect(captured).toHaveLength(1);
    expect(captured[0].params[6]).toBe("promotion_envelope_invalid");
    expect(String(captured[0].params[7])).toContain("tenantId(mismatch)");
  });

  it("holds a valid envelope as unconfirmed when Neon is unavailable", async () => {
    const captured: { sql: string; params: unknown[] }[] = [];
    const env = { D1: makeQuarantineDb(captured) } as any;

    await handleExecutionOutcome(outcomeMessage(), env);

    expect(captured).toHaveLength(1);
    expect(captured[0].params[6]).toBe("sectorize_write_failed");
    expect(String(captured[0].params[7])).toContain("neon_unavailable");
  });
});
