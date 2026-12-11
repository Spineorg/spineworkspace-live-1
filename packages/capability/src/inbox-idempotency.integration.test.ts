import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { expect, it } from "vitest";
import { createCanonicalRegistry } from "./catalog";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { policySnapshot } from "./governance";
import { issueApprovalToken } from "./approval";
import { buildAuthorizedCommand } from "./authorization";
import { D1ApprovalReplayStore, D1IdempotencyStore } from "./d1-stores";
import { executeGoverned, ProviderAdapterRegistry } from "./execution";
import { TENANT, approverActor, emailSendEffects, emailSendInput, executionContext, gmailConnection, humanActor } from "./fixtures";

it("does not redispatch an Inbox proposal after a fresh plan and approval over a shared D1 ledger", async () => {
  const db = new DatabaseSync(":memory:");
  try {
    db.exec(`CREATE TABLE execution_idempotency (
      tenant_id TEXT NOT NULL, idempotency_key TEXT NOT NULL, execution_id TEXT NOT NULL,
      claimed_at TEXT NOT NULL, PRIMARY KEY(tenant_id, idempotency_key));
      CREATE TABLE approval_token_uses(jti TEXT PRIMARY KEY, expires_at_ms INTEGER NOT NULL, used_at TEXT NOT NULL);`);
    const d1 = { prepare(sql: string) {
      let args: SQLInputValue[] = [];
      const statement = {
        bind(...values: unknown[]) { args = values as SQLInputValue[]; return statement; },
        async run() { const result = db.prepare(sql).run(...args); return { success: true, meta: { changes: Number(result.changes) } }; },
        async first<T>() { return (db.prepare(sql).get(...args) ?? null) as T | null; },
        async all<T>() { return { results: db.prepare(sql).all(...args) as T[] }; },
      };
      return statement;
    } };
    const policy = policySnapshot(TENANT);
    const fabric = new CapabilityFabric(createCanonicalRegistry(), new StaticConnectionLookup([gmailConnection]), new StaticPolicySource(policy));
    const prepare = async (correlationId: string) => {
      const result = await fabric.prepareAction({
        intent: { capabilityId: "email.send", input: emailSendInput }, actor: humanActor,
        context: { ...executionContext, correlationId }, expectedEffects: emailSendEffects,
        idempotencyKey: "inbox-proposal-7:version-1",
      });
      if (result.state !== "healthy") throw new Error("Fixture preparation failed");
      return result.data;
    };
    const firstPlan = await prepare("fresh-prepare-a"), nextPlan = await prepare("fresh-prepare-b");
    expect(firstPlan.plan.id).not.toBe(nextPlan.plan.id);
    expect(firstPlan.decision.id).not.toBe(nextPlan.decision.id);
    expect(firstPlan.plan.idempotencyKey).toBe(nextPlan.plan.idempotencyKey);
    const plans = new Map([firstPlan, nextPlan].map(({ plan }) => [plan.id, plan]));
    const decisions = new Map([firstPlan, nextPlan].map(({ decision }) => [decision.id, decision]));
    const store = {
      async getExecutionPlan(tenant: string, id: string) { const plan = plans.get(id); return plan?.tenantId === tenant ? plan : null; },
      async getGovernanceDecision(tenant: string, id: string) { const decision = decisions.get(id); return decision?.tenantId === tenant ? decision : null; },
    };
    let dispatches = 0;
    const adapters = new ProviderAdapterRegistry();
    adapters.register({ toolCapabilityId: firstPlan.plan.toolCapabilityId,
      async dispatch() { dispatches++; return { acknowledged: true, providerReference: "local-fixture" }; },
      async observe() { return []; },
    });
    const secret = "local-idempotency-proof-only";
    const run = async (prepared: typeof firstPlan) => {
      const token = await issueApprovalToken({ decision: prepared.decision, approver: approverActor, policy, connectionId: prepared.plan.connectionId, secret });
      return executeGoverned({ command: buildAuthorizedCommand(prepared.plan, prepared.decision, token.token), store,
        replayStore: new D1ApprovalReplayStore(d1), idempotencyStore: new D1IdempotencyStore(d1), approvalSecret: secret, adapters });
    };
    expect((await run(firstPlan)).complete).toBe(false);
    await expect(run(nextPlan)).rejects.toMatchObject({ code: "duplicate_execution" });
    expect(dispatches).toBe(1);
    expect(db.prepare("SELECT COUNT(*) AS n FROM execution_idempotency").get()?.n).toBe(1);
  } finally { db.close(); }
});
