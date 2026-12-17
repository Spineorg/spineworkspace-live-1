import { describe, expect, it, vi } from "vitest";
import { generateProposals } from "./proposals";
import { dispatchApproved, resolveActiveDomainAgents } from "./coordination";
import type { Env, Proposal, Reasoning } from "./types";

function mockEnv(overrides: Partial<Env> = {}): Env {
  return {
    TWIN_STATE: {} as Env["TWIN_STATE"],
    INTELLIGENCE: { fetch: vi.fn() } as unknown as Fetcher,
    MCP_CONNECTOR: {
      fetch: vi.fn(async () => new Response(JSON.stringify({ status: "ok" }))),
    } as unknown as Fetcher,
    PIPELINE: { fetch: vi.fn() } as unknown as Fetcher,
    CONTINUITY: { fetch: vi.fn() } as unknown as Fetcher,
    PROPOSAL_QUEUE: { send: vi.fn() } as unknown as Queue,
    ACT_QUEUE: { send: vi.fn() } as unknown as Queue,
    CACHE: { get: vi.fn(), put: vi.fn() } as unknown as KVNamespace,
    D1: {} as D1Database,
    ...overrides,
  };
}

describe("Twin Proposals Authority & Governance Invariants", () => {
  it("never auto-approves proposals as twin-auto, always creates pending proposals", async () => {
    const env = mockEnv();
    const reasoning: Reasoning = {
      observations: ["Observation 1"],
      risks: [],
      suggestedActions: [
        {
          id: "act-1",
          type: "act_dispatch",
          target: "crm.deal.update",
          reasoning: "Test action",
          impact: "Update deal",
          risk: "Low",
          requiresApproval: false, // Model requested false
          suggestedApprover: "auto",
        },
      ],
      priority: "normal",
    };

    const proposals = await generateProposals(reasoning, env, "tenant-test");

    expect(proposals).toHaveLength(1);
    const proposal = proposals[0];
    expect(proposal.status).toBe("pending");
    expect(proposal.approvedBy).toBeUndefined();
    expect(proposal.approvedAt).toBeUndefined();

    // Act queue must NOT have been sent an unapproved action
    expect(env.ACT_QUEUE.send).not.toHaveBeenCalled();

    // Proposal queue must receive the pending proposal for external governance
    expect(env.PROPOSAL_QUEUE.send).toHaveBeenCalledWith(
      expect.objectContaining({
        proposal_id: proposal.id,
        action: "act_dispatch",
      })
    );

    // MCP envelope must not use Admin role
    const mcpFetch = env.MCP_CONNECTOR.fetch as unknown as ReturnType<typeof vi.fn>;
    expect(mcpFetch).toHaveBeenCalledOnce();
    const request = mcpFetch.mock.calls[0][0] as Request;
    const body = (await request.json()) as any;
    expect(body.actor.roles).toEqual(["twin"]);
    expect(body.actor.roles).not.toContain("Admin");
  });

  it("prepares proposals through single authoritative Govern contract (/v1/capability/prepare) and projects governPlanId + workId/goalId/kpiId", async () => {
    const governFetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            planId: "gov-plan-9001",
            verdict: "require_approval",
          })
        )
    );
    const env = mockEnv({
      GOVERN: { fetch: governFetch } as unknown as Fetcher,
    });
    const reasoning: Reasoning = {
      observations: ["Renewal risk detected"],
      risks: ["Churn risk"],
      suggestedActions: [
        {
          id: "act-99",
          type: "act_dispatch",
          target: "crm.renewal.escalate",
          capabilityId: "crm.renewal.escalate",
          workId: "work-77",
          goalId: "goal-nrr",
          kpiId: "kpi-grr",
          accountId: "acc-42",
          reasoning: "Escalate at-risk renewal",
          impact: "Retain $150k ARR",
          risk: "Medium",
          requiresApproval: true,
          suggestedApprover: "founder",
        },
      ],
      priority: "high",
    };

    const proposals = await generateProposals(reasoning, env, "tenant-enterprise");
    expect(proposals).toHaveLength(1);
    expect(proposals[0].id).toBe("gov-plan-9001");
    expect(proposals[0].governPlanId).toBe("gov-plan-9001");
    expect(proposals[0].authority).toBe("govern");
    expect(governFetch).toHaveBeenCalledOnce();

    expect(env.PROPOSAL_QUEUE.send).toHaveBeenCalledWith(
      expect.objectContaining({
        proposal_id: "gov-plan-9001",
        govern_plan_id: "gov-plan-9001",
        authority: "govern",
        work_id: "work-77",
        goal_id: "goal-nrr",
        kpi_id: "kpi-grr",
        capability_id: "crm.renewal.escalate",
      })
    );
  });

  it("dispatchApproved refuses to dispatch proposals with twin-auto approval or unapproved status", async () => {
    const env = mockEnv();
    const proposals: Proposal[] = [
      {
        id: "prop-1",
        status: "approved",
        approvedBy: "twin-auto", // Illegitimate self-approval
        createdAt: new Date().toISOString(),
        action: {
          id: "a-1",
          type: "act_dispatch",
          target: "deal",
          reasoning: "r",
          impact: "i",
          risk: "low",
          requiresApproval: false,
          suggestedApprover: "auto",
        },
      },
      {
        id: "prop-2",
        status: "pending", // Unapproved
        createdAt: new Date().toISOString(),
        action: {
          id: "a-2",
          type: "act_dispatch",
          target: "deal",
          reasoning: "r",
          impact: "i",
          risk: "low",
          requiresApproval: true,
          suggestedApprover: "founder",
        },
      },
      {
        id: "prop-3",
        status: "approved",
        approvedBy: "usr_human_founder_1", // Authoritative human approval
        createdAt: new Date().toISOString(),
        action: {
          id: "a-3",
          type: "act_dispatch",
          target: "deal",
          reasoning: "r",
          impact: "i",
          risk: "low",
          requiresApproval: true,
          suggestedApprover: "founder",
        },
      },
    ];

    const dispatched = await dispatchApproved(proposals, env);

    // Only the legitimately approved proposal (prop-3) should be dispatched
    expect(dispatched).toEqual(["prop-3"]);
    expect(env.ACT_QUEUE.send).toHaveBeenCalledOnce();
    expect(env.ACT_QUEUE.send).toHaveBeenCalledWith(
      expect.objectContaining({
        proposal_id: "prop-3",
      })
    );
  });

  it("dynamically activates domain agents based on tenant allowedDomains, role/department, and signals", () => {
    const revAndEng = resolveActiveDomainAgents({
      allowedDomains: ["revenue", "product_service"],
      role: "Account Executive",
      department: "Sales",
      signals: [{ id: "sig-inc-1", label: "Critical production outage & latency spike" }],
    });

    expect(revAndEng.map((a) => a.domain)).toEqual(["revenue", "product_service"]);
    expect(revAndEng.find((a) => a.domain === "product_service")?.activatedBy).toBe("signal_scope");
    expect(revAndEng.find((a) => a.domain === "revenue")?.activatedBy).toBe("role_department");
    // Unentitled domains are never activated
    expect(revAndEng.find((a) => a.domain === "operations")).toBeUndefined();
  });
});
