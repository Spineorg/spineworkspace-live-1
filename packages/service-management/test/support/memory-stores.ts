// Test-only in-memory stores with the same contracts as packages/database's stores.
import type { GovernedExecutionStore } from "../../../database/src/governed-execution";
import type { ModelDelegationStore } from "../../../database/src/model-delegation";
import type { GovernedActionPlan, GovernedExecutionReceipt, SyncJournalEvent, TenantConnectorBinding } from "../../../../contracts/governed-execution";
import type { ModelDelegationRecord } from "../../../../contracts/model-delegation";

export function memoryGovernedExecutionStore(): GovernedExecutionStore {
  const bindings = new Map<string, TenantConnectorBinding>();
  const plans = new Map<string, GovernedActionPlan>();
  const receipts = new Map<string, GovernedExecutionReceipt>();
  const claimed = new Set<string>();
  const journal: SyncJournalEvent[] = [];
  const key = (tenantId: string, workspaceId: string, id: string) => `${tenantId}\u0000${workspaceId}\u0000${id}`;
  const update = (planHash: string, state: "approved" | "rejected", approvedBy: string, auditReason: string) => {
    const plan = plans.get(planHash);
    if (!plan) throw new Error("plan_not_found");
    if (plan.state !== "proposal") throw new Error("plan_not_approvable");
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
    async claimExecution(scope, planHash) {
      const plan = plans.get(planHash);
      if (!plan || plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId || plan.state !== "approved") return false;
      if (claimed.has(planHash) || receipts.has(planHash)) return false;
      claimed.add(planHash);
      return true;
    },
    async putReceipt(scope, receipt) {
      const plan = plans.get(receipt.planHash);
      if (plan && (plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId)) throw new Error("receipt_scope_conflict");
      receipts.set(receipt.planHash, structuredClone(receipt));
      return structuredClone(receipt);
    },
    async getReceipt(scope, planHash) {
      const plan = plans.get(planHash);
      if (plan && (plan.tenantId !== scope.tenantId || plan.workspaceId !== scope.workspaceId)) return null;
      const found = receipts.get(planHash);
      return found ? structuredClone(found) : null;
    },
    async appendSync(event) { const inserted = { ...event, id: `sync_${journal.length + 1}`, createdAt: new Date().toISOString() }; journal.push(inserted); return inserted; },
    async listSync(tenantId, workspaceId) { return journal.filter((event) => event.tenantId === tenantId && event.workspaceId === workspaceId); },
  };
}

export function memoryModelDelegationStore(): ModelDelegationStore {
  const records = new Map<string, ModelDelegationRecord>();
  return {
    kind: "memory",
    async put(record) { records.set(record.id, structuredClone(record)); return structuredClone(record); },
    async get(tenantId, workspaceId, id) { const found = records.get(id); return found && found.tenantId === tenantId && found.workspaceId === workspaceId ? structuredClone(found) : null; },
    async list(tenantId, workspaceId, limit = 30) { return [...records.values()].filter((record) => record.tenantId === tenantId && record.workspaceId === workspaceId).slice(-limit).reverse().map((record) => structuredClone(record)); },
  };
}
