// Test-only in-memory store with the same contract as packages/database's governed execution stores.
import type { GovernedExecutionStore } from "../../../database/src/governed-execution";
import type { GovernedActionPlan, GovernedExecutionReceipt, SyncJournalEvent, TenantConnectorBinding } from "../../../../contracts/governed-execution";

export function memoryGovernedExecutionStore(): GovernedExecutionStore {
  const bindings = new Map<string, TenantConnectorBinding>();
  const plans = new Map<string, GovernedActionPlan>();
  const receipts = new Map<string, GovernedExecutionReceipt>();
  const journal: SyncJournalEvent[] = [];
  const key = (tenantId: string, workspaceId: string, id: string) => `${tenantId}\u0000${workspaceId}\u0000${id}`;
  const update = (planHash: string, state: "approved" | "rejected", approvedBy: string, auditReason: string) => {
    const plan = plans.get(planHash);
    if (!plan) throw new Error("plan_not_found");
    plans.set(planHash, { ...plan, state, approvedBy, auditReason, updatedAt: new Date().toISOString() });
  };
  return {
    kind: "memory",
    async getBinding(tenantId, workspaceId, bindingId) { const found = bindings.get(key(tenantId, workspaceId, bindingId)); return found ? { ...found } : null; },
    async putBinding(binding) { bindings.set(key(binding.tenantId, binding.workspaceId, binding.id), { ...binding }); return { ...binding }; },
    async listBindings(tenantId, workspaceId) { return [...bindings.values()].filter((item) => item.tenantId === tenantId && item.workspaceId === workspaceId); },
    async putPlan(plan) { if (!plans.has(plan.planHash)) plans.set(plan.planHash, structuredClone(plan)); return structuredClone(plans.get(plan.planHash)!); },
    async getPlan(planHash) { const found = plans.get(planHash); return found ? structuredClone(found) : null; },
    async listPlans(tenantId, workspaceId) { return [...plans.values()].filter((plan) => plan.tenantId === tenantId && plan.workspaceId === workspaceId).map((plan) => structuredClone(plan)); },
    async listReceipts(tenantId, workspaceId) {
      const owned = new Set([...plans.values()].filter((plan) => plan.tenantId === tenantId && plan.workspaceId === workspaceId).map((plan) => plan.planHash));
      return [...receipts.values()].filter((receipt) => owned.has(receipt.planHash)).map((receipt) => structuredClone(receipt));
    },
    async markApproved(planHash, approvedBy, auditReason) { update(planHash, "approved", approvedBy, auditReason); },
    async markRejected(planHash, approvedBy, auditReason) { update(planHash, "rejected", approvedBy, auditReason); },
    async putReceipt(receipt) { receipts.set(receipt.planHash, structuredClone(receipt)); return structuredClone(receipt); },
    async getReceipt(planHash) { const found = receipts.get(planHash); return found ? structuredClone(found) : null; },
    async appendSync(event) { const inserted = { ...event, id: `sync_${journal.length + 1}`, createdAt: new Date().toISOString() }; journal.push(inserted); return inserted; },
    async listSync(tenantId, workspaceId) { return journal.filter((event) => event.tenantId === tenantId && event.workspaceId === workspaceId); },
  };
}
