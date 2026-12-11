/**
 * Customer Zero vertical slice — the full runtime contract, in order.
 *
 *   select customer/deal → projection context → Twin drafts → assign Twin
 *   → semantic capability email.send → Gmail connection resolved
 *   → immutable execution plan → Governance = approval_required
 *   → human approves → approval token → Hermes verifies authority
 *   → Gmail tool capability executes → provider reality observed
 *   → reconciliation → promotion envelope → projection invalidation
 *   → evidence chain
 */

import { describe, expect, it } from "vitest";

import { createCanonicalRegistry } from "./catalog";
import { CapabilityFabric, StaticConnectionLookup, StaticPolicySource } from "./fabric";
import { policySnapshot } from "./governance";
import { InMemoryReplayStore, issueApprovalToken } from "./approval";
import {
  InMemoryIdempotencyStore,
  buildAuthorizedCommand,
  type AuthorityStore,
} from "./authorization";
import {
  ProviderAdapterRegistry,
  executeGoverned,
  type ProviderCapabilityAdapter,
  type ProviderDispatch,
  type ProviderDispatchResult,
} from "./execution";
import type { ExecutionPlan } from "./execution-plan";
import type { GovernanceDecision } from "./governance";
import type { ObservedEffect } from "./reconciliation";
import { projectionInvalidationKeys } from "./promotion";
import { isHealthy } from "./runtime-result";
import { structuredError } from "./runtime-result";
import {
  TENANT,
  approverActor,
  emailSendEffects,
  emailSendInput,
  executionContext,
  gmailConnection,
  humanActor,
  twinActor,
} from "./fixtures";

const SECRET = "customer-zero-secret";
const policy = policySnapshot(TENANT);

class MemoryAuthorityStore implements AuthorityStore {
  readonly plans = new Map<string, ExecutionPlan>();
  readonly decisions = new Map<string, GovernanceDecision>();

  async getExecutionPlan(tenantId: string, planId: string) {
    return this.plans.get(`${tenantId}:${planId}`) ?? null;
  }
  async getGovernanceDecision(tenantId: string, decisionId: string) {
    return this.decisions.get(`${tenantId}:${decisionId}`) ?? null;
  }
}

/**
 * Stands in for the Gmail connector. It records what it was asked to do and
 * only reports an effect on read-back, so a dispatch that never landed cannot
 * masquerade as a sent message.
 */
class RecordingGmailAdapter implements ProviderCapabilityAdapter {
  readonly toolCapabilityId = "gmail.email.send@2";
  readonly dispatched: ProviderDispatch[] = [];
  readonly sent = new Map<string, Record<string, unknown>>();

  constructor(private readonly behaviour: "sends" | "acknowledges_only" | "rejects" = "sends") {}

  async dispatch(request: ProviderDispatch): Promise<ProviderDispatchResult> {
    this.dispatched.push(request);

    if (this.behaviour === "rejects") {
      return {
        acknowledged: false,
        error: structuredError("provider_rejected", "Gmail refused the message", {
          retryable: false,
        }),
      };
    }

    const providerReference = `gmail_msg_${this.dispatched.length}`;
    if (this.behaviour === "sends") {
      // Idempotency: the same key must never produce a second message.
      if (!this.sent.has(request.idempotencyKey)) {
        this.sent.set(request.idempotencyKey, {
          status: "SENT",
          to: request.normalizedInput.to,
          subject: request.normalizedInput.subject,
        });
      }
    }
    return { acknowledged: true, providerReference };
  }

  async observe(
    request: ProviderDispatch,
    dispatchResult: ProviderDispatchResult
  ): Promise<readonly ObservedEffect[]> {
    const record = this.sent.get(request.idempotencyKey);
    if (!record) return [];
    return [
      {
        kind: "email_message",
        operation: "send",
        targetType: "gmail_message",
        targetId: dispatchResult.providerReference,
        observedAt: new Date().toISOString(),
        source: "provider_read_back",
        attributes: record,
      },
    ];
  }
}

function newFabric() {
  return new CapabilityFabric(
    createCanonicalRegistry(),
    new StaticConnectionLookup([gmailConnection]),
    new StaticPolicySource(policy)
  );
}

async function runSlice(
  adapter: RecordingGmailAdapter,
  options: { actor?: typeof humanActor; withApproval?: boolean } = {}
) {
  const fabric = newFabric();
  const store = new MemoryAuthorityStore();
  const replayStore = new InMemoryReplayStore();
  const idempotencyStore = new InMemoryIdempotencyStore();
  const adapters = new ProviderAdapterRegistry();
  adapters.register(adapter);

  // The Twin drafts; the human's actor context carries the intent.
  const prepared = await fabric.prepareAction({
    intent: { capabilityId: "email.send", input: emailSendInput },
    actor: options.actor ?? humanActor,
    context: { ...executionContext, origin: "twin" },
    expectedEffects: emailSendEffects,
    evidenceContext: [
      {
        id: "evi_thread_1",
        kind: "source_record",
        capturedAt: "2026-08-19T11:59:00.000Z",
        summary: "Prior correspondence with the customer contact.",
      },
      {
        id: "evi_twin_1",
        kind: "twin_reasoning",
        capturedAt: "2026-08-19T11:59:30.000Z",
        summary: "Twin drafted the follow-up from the renewal timeline.",
      },
    ],
  });
  if (!isHealthy(prepared)) throw new Error(`prepare failed: ${JSON.stringify(prepared)}`);
  const { plan, decision } = prepared.data;

  store.plans.set(`${plan.tenantId}:${plan.id}`, plan);
  store.decisions.set(`${decision.tenantId}:${decision.id}`, decision);

  let approvalToken: string | undefined;
  let approvedBy: string | undefined;
  if (options.withApproval !== false && decision.decision === "approval_required") {
    const approval = await issueApprovalToken({
      decision,
      approver: approverActor,
      policy,
      connectionId: plan.connectionId,
      secret: SECRET,
    });
    approvalToken = approval.token;
    approvedBy = approval.claims.approvedBy;
  }

  const command = buildAuthorizedCommand(plan, decision, approvalToken);

  const execute = () =>
    executeGoverned({
      command,
      store,
      replayStore,
      idempotencyStore,
      approvalSecret: SECRET,
      adapters,
    });

  return { fabric, plan, decision, command, execute, approvedBy, adapter };
}

describe("Customer Zero: intent → capability → governance → approval → hermes → reconciliation → promotion", () => {
  it("completes the whole chain and produces an evidence chain", async () => {
    const adapter = new RecordingGmailAdapter("sends");
    const slice = await runSlice(adapter);

    // Governance held the action for a human.
    expect(slice.decision.decision).toBe("approval_required");

    const result = await slice.execute();

    // Provider was dispatched once, through the resolved tenant connection.
    expect(adapter.dispatched).toHaveLength(1);
    expect(adapter.dispatched[0]?.connectionId).toBe(gmailConnection.id);
    expect(adapter.dispatched[0]?.toolCapabilityId).toBe("gmail.email.send@2");

    // Reality was read back and matched the plan's expected effects.
    expect(result.reconciliation.state).toBe("reconciled");
    expect(result.complete).toBe(true);

    // Only then is the outcome promotable into canonical Spine truth.
    expect(result.promotion.promotable).toBe(true);
    expect(result.promotion.approvedBy).toBe(slice.approvedBy);

    // The full evidence chain is reconstructable from the envelope alone.
    const chain = result.promotion.chain;
    expect(chain).toMatchObject({
      tenantId: TENANT,
      capabilityId: "email.send",
      toolCapabilityId: "gmail.email.send@2",
      connectionId: gmailConnection.id,
      executionPlanId: slice.plan.id,
      governanceDecisionId: slice.decision.id,
      executionId: result.executionId,
      reconciliationId: result.reconciliation.id,
    });
    expect(chain.correlationId).toBe(executionContext.correlationId);
    expect(slice.plan.evidenceContext.map((e) => e.kind)).toContain("twin_reasoning");

    // Projections bound to the work are invalidated.
    expect(projectionInvalidationKeys(result.promotion).length).toBeGreaterThan(0);
  });

  it("never reaches the provider when the human has not approved", async () => {
    const adapter = new RecordingGmailAdapter("sends");
    const slice = await runSlice(adapter, { withApproval: false });

    await expect(slice.execute()).rejects.toMatchObject({ code: "approval_token_required" });
    expect(adapter.dispatched).toHaveLength(0);
  });

  it("holds a Twin-originated action for human approval and still executes under it", async () => {
    const adapter = new RecordingGmailAdapter("sends");
    const slice = await runSlice(adapter, { actor: twinActor });

    expect(slice.decision.reasonCodes).toContain("non_human_actor_requires_human_approval");
    const result = await slice.execute();
    expect(result.complete).toBe(true);
  });

  it("does not report completion when the provider acknowledged but nothing was sent", async () => {
    const adapter = new RecordingGmailAdapter("acknowledges_only");
    const slice = await runSlice(adapter);

    const result = await slice.execute();

    expect(result.dispatch.acknowledged).toBe(true);
    expect(result.reconciliation.state).toBe("reconciliation_failed");
    expect(result.complete).toBe(false);
    expect(result.promotion.promotable).toBe(false);
  });

  it("reports a provider rejection as a failure, never as success", async () => {
    const adapter = new RecordingGmailAdapter("rejects");
    const slice = await runSlice(adapter);

    const result = await slice.execute();

    expect(result.dispatch.error?.code).toBe("provider_rejected");
    expect(result.reconciliation.state).toBe("reconciliation_failed");
    expect(result.complete).toBe(false);
    expect(result.promotion.promotable).toBe(false);
  });

  it("refuses a second execution of the same approved plan", async () => {
    const adapter = new RecordingGmailAdapter("sends");
    const slice = await runSlice(adapter);

    await slice.execute();
    await expect(slice.execute()).rejects.toMatchObject({ code: "approval_token_rejected" });
    expect(adapter.dispatched).toHaveLength(1);
  });
});
