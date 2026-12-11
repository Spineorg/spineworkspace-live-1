/**
 * RCC-RECON-01 / RCC-PROMO-01 / RCC-SYNC-01 / RCC-PROJ-01 / RCC-GRAMMAR-01
 * conformance tests (task 10.6).
 *
 * Return-path wiring: every reconciled outcome resolves to exactly one of
 * PROMOTE / HOLD / REJECT / NO_OP; a provider ACK alone never presents
 * completion; re-ingestion is keyed by correlation id. Projection is
 * Spine-backed and refreshes via invalidation keys. The interaction grammar
 * primitives are domain-agnostic.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";

import {
  createExecutionPlan,
  ingestOutcome,
  isPresentableAsComplete,
  resolvePromotionOutcome,
  toSyncMutation,
  type ActorContext,
  type ExecutionContext,
  type ResolvedCapability,
  type ReconciliationResult,
} from "./index";

// ── fixtures ─────────────────────────────────────────────────────────────────

function resolvedFor(): ResolvedCapability {
  return {
    semanticCapability: {
      id: "crm.task.create",
      domain: "crm",
      name: "task.create",
      description: "create a follow-up task",
      inputSchema: { type: "object" },
    },
    toolCapability: {
      id: "tool.crm.task.create",
      capabilityId: "crm.task.create",
      provider: "acme",
      version: "1",
      connectionType: "api",
      operation: "task.create",
      inputSchema: { type: "object" },
      riskClass: "low",
      reversibility: "reversible",
      effectSignature: { kind: "crm.task", operation: "create", targetType: "task" },
      scopes: ["write"],
      enabled: true,
      route: "connector",
    },
    connectionId: "c_1",
    tenantId: "t_1",
    workspaceId: "w_1",
  };
}

const actor: ActorContext = {
  actorId: "a_1",
  actorType: "human",
  tenantId: "t_1",
  workspaceId: "w_1",
  roles: ["Owner"],
  permissions: [],
};
const context: ExecutionContext = { correlationId: "cor_1", origin: "workbench" };

async function planFor() {
  return createExecutionPlan({
    resolved: resolvedFor(),
    actor,
    context,
    normalizedInput: { subject: "Follow up" },
    expectedEffects: [{ description: "task created", targetId: "task_1" }],
  });
}

const decision = {
  id: "gd_1",
  decision: "allowed",
  reasonCodes: [],
  capabilityId: "crm.task.create",
  toolCapabilityId: "tool.crm.task.create",
  tenantId: "t_1",
  workspaceId: "w_1",
  actorId: "a_1",
  policySnapshotId: "pol_1",
  evidenceRequirements: [],
  executionPlanId: "xpl_1",
  planHash: "hash",
} as never;

function reconciliation(
  state: ReconciliationResult["state"],
  matches: unknown[] = []
): ReconciliationResult {
  return {
    id: `rec_${state}`,
    executionId: "exe_1",
    executionPlanId: "xpl_1",
    tenantId: "t_1",
    workspaceId: "w_1",
    state,
    matches: matches as never,
    unexpectedEffects: [],
    reconciledAt: "2026-09-13T00:00:00.000Z",
  };
}

const outcomeEvent = {
  executionId: "exe_1",
  correlationId: "cor_1",
  providerAck: { status: 200 },
};

// ── state → outcome mapping ──────────────────────────────────────────────────

describe("10.6 · return path — one canonical outcome per reconciliation", () => {
  it("reconciled and promoted map to PROMOTE", () => {
    expect(resolvePromotionOutcome(reconciliation("reconciled"))).toBe("PROMOTE");
    expect(resolvePromotionOutcome(reconciliation("promoted"))).toBe("PROMOTE");
  });

  it("partially_reconciled maps to HOLD — never promoted", () => {
    expect(resolvePromotionOutcome(reconciliation("partially_reconciled"))).toBe("HOLD");
  });

  it("reconciliation_failed maps to REJECT — failure preserved, no canonical write", () => {
    expect(resolvePromotionOutcome(reconciliation("reconciliation_failed"))).toBe("REJECT");
  });

  it("no observed effect maps to NO_OP", () => {
    for (const state of ["dispatched", "provider_acknowledged", "reconciling"] as const) {
      expect(resolvePromotionOutcome(reconciliation(state))).toBe("NO_OP");
    }
  });

  it("property: the outcome agrees with the envelope's derived promotable flag", () => {
    const states = [
      "dispatched",
      "provider_acknowledged",
      "reconciling",
      "reconciled",
      "partially_reconciled",
      "reconciliation_failed",
      "promoted",
    ] as const;
    fc.assert(
      fc.property(fc.constantFrom(...states), fc.integer({ min: 0, max: 3 }), (state, n) => {
        const rec = reconciliation(
          state,
          Array.from({ length: n }, (_, i) => ({ id: `m${i}` }))
        );
        const outcome = resolvePromotionOutcome(rec);
        if (isPresentableAsComplete(state)) expect(outcome).toBe("PROMOTE");
        else expect(["HOLD", "REJECT", "NO_OP"]).toContain(outcome);
      })
    );
  });
});

describe("10.6 · ingestOutcome — honest workbench states and projection keys", () => {
  it("a provider ACK alone never presents completion", async () => {
    const plan = await planFor();
    // The adapter reported HTTP 2xx, but nothing was independently observed.
    const result = ingestOutcome(
      outcomeEvent,
      plan,
      decision,
      reconciliation("provider_acknowledged"),
      new Date("2026-09-13T00:00:00Z")
    );
    expect(result.workbenchState).toBe("verification_pending");
    expect(result.outcome).toBe("NO_OP");
    expect(result.envelope.promotable).toBe(false);
  });

  it("a reconciled outcome presents completed with derived promotable", async () => {
    const plan = await planFor();
    const result = ingestOutcome(
      outcomeEvent,
      plan,
      decision,
      reconciliation("reconciled", [{ id: "m1", kind: "effect", ok: true }]),
      new Date("2026-09-13T00:00:00Z")
    );
    expect(result.workbenchState).toBe("completed");
    expect(result.outcome).toBe("PROMOTE");
    expect(result.envelope.promotable).toBe(true);
  });

  it("a failed reconciliation requires reconciliation_required, never completed", async () => {
    const plan = await planFor();
    const result = ingestOutcome(
      { ...outcomeEvent, error: { code: "provider_5xx", message: "upstream failed" } },
      plan,
      decision,
      reconciliation("reconciliation_failed"),
      new Date("2026-09-13T00:00:00Z")
    );
    expect(result.workbenchState).toBe("reconciliation_required");
    expect(result.outcome).toBe("REJECT");
  });

  it("projection invalidation keys are derived and tenant-scoped", async () => {
    const plan = await planFor();
    const result = ingestOutcome(
      outcomeEvent,
      plan,
      decision,
      reconciliation("reconciled", [{ id: "m1" }]),
      new Date("2026-09-13T00:00:00Z")
    );
    expect(result.projectionInvalidationKeys.length).toBeGreaterThan(0);
    for (const key of result.projectionInvalidationKeys) {
      expect(key.startsWith("projection:t_1:")).toBe(true);
    }
  });
});

describe("10.6 · sync re-ingestion is correlation-keyed", () => {
  it("the sync mutation carries the correlation id, enabling idempotent re-ingestion", async () => {
    const rec = reconciliation("reconciled", [{ id: "m1" }]);
    const evt = { ...outcomeEvent };
    const m1 = toSyncMutation(evt, rec);
    const m2 = toSyncMutation({ ...evt }, { ...rec });
    // Same correlation id → the same logical mutation; redelivery collapses.
    expect(m1.correlationId).toBe(m2.correlationId);
    expect(m1.correlationId).toBe("cor_1");
    expect(Object.isFrozen(m1)).toBe(true);
  });
});

// ── projection and grammar neutrality ────────────────────────────────────────

describe("10.6 · projection is Spine-backed; grammar is domain-agnostic", () => {
  it("projection reads map to Spine-owned state — no parallel store in the projection engine", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const dir = join(import.meta.dirname ?? __dirname, "../../projection-engine/src");
    const { readdirSync } = await import("node:fs");
    const violations: string[] = [];
    for (const file of readdirSync(dir)) {
      if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
      const src = readFileSync(join(dir, file), "utf-8");
      const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      // The projection engine reads projections/Spine state; it must not call
      // provider APIs or hold its own canonical store.
      if (
        /fetch\s*\(\s*[`'"]https?:\/\/(api\.(anthropic|openai)|api\.hubapi|.*\.salesforce\.com)/i.test(
          code
        )
      ) {
        violations.push(`${file}: provider call from projection engine`);
      }
      if (/(CREATE TABLE|INSERT INTO)\s+(canonical_|spine_)/i.test(code)) {
        violations.push(`${file}: projection engine writes canonical state`);
      }
    }
    expect(violations, violations.join("; ")).toEqual([]);
  });

  it("the interaction grammar primitives are domain-agnostic", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const paths = ["../../workbenches/src", "../../workbench-config/src"];
    const { existsSync, readdirSync } = await import("node:fs");
    const violations: string[] = [];
    for (const rel of paths) {
      const dir = join(import.meta.dirname ?? __dirname, rel);
      if (!existsSync(dir)) continue;
      for (const file of readdirSync(dir)) {
        if (!file.endsWith(".ts") || file.endsWith(".test.ts")) continue;
        const src = readFileSync(join(dir, file), "utf-8");
        const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
        // Primitives must not be specialized to accounts: a hard-coded
        // account-only branch in a shared primitive is a finding.
        if (/STORE IN SPINE|ASK YOUR TWIN|ASSIGN YOUR TWIN|APPROVE TWIN/i.test(code)) {
          if (/account[_-]?only|accountsOnly/i.test(code)) {
            violations.push(`${file}: account-specific primitive`);
          }
        }
      }
    }
    expect(violations, violations.join("; ")).toEqual([]);
  });
});
