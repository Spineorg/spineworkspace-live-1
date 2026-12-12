import { beforeEach, describe, expect, it, vi } from "vitest";

const store: Array<Record<string, unknown>> = [];

vi.mock("@neondatabase/serverless", () => ({
  neon: () => (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join(" ");
    if (text.includes("INSERT INTO spine.continuity_runs")) {
      store.push({
        run_id: values[1],
        tenant_id: values[2],
        work_id: values[3],
        capability_id: values[13],
        reconciliation_state: values[30],
        metadata: values[38],
      });
      return Promise.resolve([]);
    }
    if (text.includes("FROM spine.continuity_runs")) {
      return Promise.resolve(store.filter((row) => row.tenant_id === values[0]));
    }
    return Promise.resolve([]);
  },
}));

import normalizer from "./index";
import { handleExecutionOutcome } from "./index";

const SECRET = "pipeline-secret";

function outcomeMessage() {
  return {
    stage: "normalize" as const,
    tenant_id: "tenant-a",
    source: "hermes",
    source_type: "execution_outcome",
    payload: {
      promotion_id: "prm-rehydrate-1",
      plan_hash: "a".repeat(64),
      reconciliation_state: "reconciled",
      observed_effects: [{ targetId: "001ABCDEF123456", attributes: { Status: "Active" } }],
      chain: {
        correlationId: "corr-rehydrate",
        tenantId: "tenant-a",
        workspaceId: "wsp_revenue",
        actorId: "user-a",
        workId: "spine-acme",
        entityId: "spine-acme",
        capabilityId: "crm.account.update",
        toolCapabilityId: "salesforce.account.update@3",
        connectionId: "con_sfdc_acme",
        executionPlanId: "plan-1",
        governanceDecisionId: "gov-1",
        executionId: "exec-1",
        reconciliationId: "rec-1",
      },
    },
    metadata: { trace_id: "corr-rehydrate", attempt: 0, received_at: new Date().toISOString() },
  };
}

describe("execution outcome rehydration", () => {
  beforeEach(() => {
    store.length = 0;
  });

  it("writes a continuity run the owning tenant can read back", async () => {
    const env = { DATABASE_URL: "postgres://neon.local/spine", SERVICE_SECRET: SECRET } as never;
    await handleExecutionOutcome(outcomeMessage() as never, env);

    const response = await normalizer.fetch(
      new Request("https://pipeline.internal/v1/continuity-runs", {
        headers: { "x-service-secret": SECRET, "x-tenant-id": "tenant-a" },
      }),
      env
    );
    const body = (await response.json()) as { runs: Array<Record<string, unknown>> };
    expect(response.status).toBe(200);
    expect(body.runs).toHaveLength(1);
    expect(body.runs[0]).toMatchObject({
      tenant_id: "tenant-a",
      work_id: "spine-acme",
      capability_id: "crm.account.update",
      reconciliation_state: "reconciled",
    });
    expect(String(body.runs[0].metadata)).toContain("001ABCDEF123456");
  });

  it("does not return that run to another tenant", async () => {
    const env = { DATABASE_URL: "postgres://neon.local/spine", SERVICE_SECRET: SECRET } as never;
    await handleExecutionOutcome(outcomeMessage() as never, env);

    const response = await normalizer.fetch(
      new Request("https://pipeline.internal/v1/continuity-runs", {
        headers: { "x-service-secret": SECRET, "x-tenant-id": "tenant-b" },
      }),
      env
    );
    const body = (await response.json()) as { runs: unknown[] };
    expect(response.status).toBe(200);
    expect(body.runs).toEqual([]);
  });

  it("refuses a read that does not present the service secret", async () => {
    const env = { DATABASE_URL: "postgres://neon.local/spine", SERVICE_SECRET: SECRET } as never;
    const response = await normalizer.fetch(
      new Request("https://pipeline.internal/v1/continuity-runs", {
        headers: { "x-tenant-id": "tenant-a" },
      }),
      env
    );
    expect(response.status).toBe(401);
  });
});
