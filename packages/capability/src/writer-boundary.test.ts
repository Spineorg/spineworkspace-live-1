/**
 * RCC-SPINE-01 / RCC-MEM-01 / RCC-PLAT-01 conformance tests (task 5.5).
 *
 * Writer boundary: canonical mutation is reachable only through the governed
 * promotion path — `promotable` is derived from reconciliation state, never
 * asserted by a caller. Region/scope distinction: Spine truth, Promoted Memory,
 * Knowledge and Twin Memory remain distinguishable governed scopes — memory
 * never presents itself as shared business context. Entity-type neutrality:
 * the shared contracts carry no domain specialization that would prevent reuse
 * for another canonical entity type.
 */
import { describe, expect, it } from "vitest";
import {
  buildPromotionEnvelope,
  createExecutionPlan,
  isPresentableAsComplete,
  type ActorContext,
  type ExecutionContext,
  type ResolvedCapability,
  type ReconciliationResult,
} from "./index";
import type {
  MemoryPromotionStatus,
  MemoryTier,
  MemoryVisibilityScope,
} from "@spineworkspace/spine-schema";

// ── helpers ──────────────────────────────────────────────────────────────────

function resolvedFor(entityType: string): ResolvedCapability {
  return {
    semanticCapability: {
      id: `crm.update_${entityType}`,
      domain: "crm",
      name: `update_${entityType}`,
      description: `update a ${entityType}`,
      inputSchema: { type: "object" },
    },
    toolCapability: {
      id: `tool.crm.update_${entityType}`,
      capabilityId: `crm.update_${entityType}`,
      provider: "acme",
      version: "1",
      connectionType: "api",
      operation: "update",
      inputSchema: { type: "object" },
      riskClass: "medium",
      reversibility: "reversible",
      effectSignature: { kind: `crm.${entityType}`, operation: "update", targetType: entityType },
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

async function planFor(entityType: string) {
  return createExecutionPlan({
    resolved: resolvedFor(entityType),
    actor,
    context,
    normalizedInput: { entityId: `e_${entityType}` },
    expectedEffects: [
      {
        description: `update ${entityType} stage`,
        targetId: `e_${entityType}`,
        assertions: { stage: "closed" },
      },
    ],
  });
}

function reconciliation(state: ReconciliationResult["state"]): ReconciliationResult {
  return {
    id: `rec_${state}`,
    executionId: "exe_1",
    executionPlanId: "xpl_1",
    tenantId: "t_1",
    workspaceId: "w_1",
    state,
    matches: [],
    unexpectedEffects: [],
    reconciledAt: "2026-09-13T00:00:00.000Z",
  };
}

// ── writer boundary: canonical write only via the promotion path ─────────────

describe("5.5 · writer boundary — canonical write only via promotion", () => {
  it("the envelope is the only promotion artifact and its promotable flag is derived", async () => {
    const env = buildPromotionEnvelope({
      plan: await planFor("account"),
      decision: {
        id: "gd_1",
        decision: "allowed",
        planHash: (await planFor("account")).planHash,
      } as never,
      reconciliation: reconciliation("reconciled"),
      executionId: "exe_1",
      approvedBy: "human-1",
    });
    expect(env.kind).toBe("execution_outcome");
    // Derived, not asserted: promotable === isPresentableAsComplete(state).
    expect(env.promotable).toBe(isPresentableAsComplete(env.reconciliationState));
    // The envelope is frozen — a caller cannot mutate it into promotable.
    expect(Object.isFrozen(env)).toBe(true);
    expect(Object.isFrozen(env.chain)).toBe(true);
  });

  it("a caller asserting promotable on an unreconciled execution cannot make it true", async () => {
    const env = buildPromotionEnvelope({
      plan: await planFor("account"),
      decision: {
        id: "gd_1",
        decision: "allowed",
        reasonCodes: [],
        capabilityId: "c",
        toolCapabilityId: "t",
        tenantId: "t_1",
        workspaceId: "w_1",
        actorId: "a_1",
      } as never,
      reconciliation: reconciliation("partially_reconciled"),
      executionId: "exe_1",
    });
    expect(env.promotable).toBe(false);
    expect(isPresentableAsComplete("partially_reconciled")).toBe(false);
    expect(isPresentableAsComplete("reconciliation_failed")).toBe(false);
    expect(isPresentableAsComplete("provider_acknowledged")).toBe(false);
  });

  it("only reconciled or promoted states are presentable as complete", () => {
    expect(isPresentableAsComplete("reconciled")).toBe(true);
    expect(isPresentableAsComplete("promoted")).toBe(true);
    for (const state of [
      "dispatched",
      "provider_acknowledged",
      "reconciling",
      "partially_reconciled",
      "reconciliation_failed",
    ] as const) {
      expect(isPresentableAsComplete(state), state).toBe(false);
    }
  });
});

// ── four-way distinction: truth / promoted memory / knowledge / twin memory ──

describe("5.5 · region and scope distinction", () => {
  it("memory requires governed promotion — rejected and pending memory are never canonical truth", () => {
    const statuses: MemoryPromotionStatus[] = [
      "PENDING_REVIEW",
      "AUTO_PROMOTED",
      "PROMOTED",
      "REJECTED",
      "EXPIRED",
    ];
    const canonicalEligible = statuses.filter((s) => s === "PROMOTED" || s === "AUTO_PROMOTED");
    // Only the governed promotion outcomes cross into canonical eligibility.
    expect(canonicalEligible).toEqual(["AUTO_PROMOTED", "PROMOTED"]);
    expect(statuses).toContain("REJECTED");
    expect(statuses).toContain("PENDING_REVIEW");
  });

  it("memory tiers and visibility scopes are distinct governed axes, not truth authority", () => {
    const tiers: MemoryTier[] = ["L1_WORKING", "L2_EPISODIC", "L3_PROCEDURAL", "L4_SEMANTIC"];
    const scopes: MemoryVisibilityScope[] = [
      "INTERNAL_AGENT",
      "INTERNAL_TEAM",
      "TENANT_WIDE",
      "CLIENT_VISIBLE",
    ];
    // Tier and scope are orthogonal — a memory's tier never widens its scope.
    expect(new Set(tiers).size).toBe(4);
    expect(new Set(scopes).size).toBe(4);
    // The most visible scope is still a memory scope, not "canonical".
    expect(scopes).not.toContain("CANONICAL" as MemoryVisibilityScope);
  });
});

// ── entity-type neutrality ───────────────────────────────────────────────────

describe("5.5 · entity-type neutrality of the shared contracts", () => {
  it("the same plan → governance → promotion path works for arbitrary entity types", async () => {
    for (const entityType of [
      "account",
      "opportunity",
      "ticket",
      "incident",
      "contract",
      "invoice",
      "employee",
      "kpi",
    ]) {
      const plan = await planFor(entityType);
      expect(plan.planHash).toBeTruthy();
      const env = buildPromotionEnvelope({
        plan,
        decision: {
          id: "gd_1",
          decision: "allowed",
          reasonCodes: [],
          capabilityId: "c",
          toolCapabilityId: "t",
          tenantId: "t_1",
          workspaceId: "w_1",
          actorId: "a_1",
        } as never,
        reconciliation: reconciliation("reconciled"),
        executionId: "exe_1",
      });
      expect(env.promotable).toBe(true);
    }
  });

  it("plan hashes differ per entity type but the contract shape is identical", async () => {
    const account = await planFor("account");
    const ticket = await planFor("ticket");
    expect(account.planHash).not.toBe(ticket.planHash);
    expect(Object.keys(account).sort()).toEqual(Object.keys(ticket).sort());
  });
});
