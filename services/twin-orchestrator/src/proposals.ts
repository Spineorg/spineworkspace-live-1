import type { Env, Reasoning, Proposal, ProposedAction } from "./types";

// MCP tool invocation envelope
function mcpInvoke(tenantId: string, toolName: string, args: Record<string, unknown>) {
  return {
    request_id: `twin-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    actor: {
      tenant_id: tenantId,
      user_id: "twin-orchestrator",
      roles: ["twin"] as const,
    },
    tool: {
      name: toolName,
      arguments: args,
    },
  };
}

export async function generateProposals(
  reasoning: Reasoning,
  env: Env,
  tenantId: string
): Promise<Proposal[]> {
  const proposals: Proposal[] = [];

  for (const action of reasoning.suggestedActions) {
    const proposal = await createProposal(action, env, tenantId);
    proposals.push(proposal);
  }

  return proposals;
}

async function createProposal(
  action: ProposedAction,
  env: Env,
  tenantId: string
): Promise<Proposal> {
  const fallbackId = `prop-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const capabilityKey = action.capabilityId || action.target;
  let governPlanId = fallbackId;
  let governVerdict: Proposal["governVerdict"] = "require_approval";
  let status: Proposal["status"] = "pending";

  // 1. Single Authoritative Govern Preparation (/v1/capability/prepare)
  // Govern + SpineAgentWork is the sole approval/execution plan authority.
  if (env.GOVERN) {
    try {
      const govRes = await env.GOVERN.fetch(
        new Request("http://govern/v1/capability/prepare", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-tenant-id": tenantId,
            "cf-worker": "twin-orchestrator",
          },
          body: JSON.stringify({
            tenantId,
            capabilityKey,
            workId: action.workId ?? null,
            goalId: action.goalId ?? null,
            kpiId: action.kpiId ?? null,
            accountId: action.accountId ?? null,
            actionType: action.type,
            target: action.target,
            rationale: action.reasoning,
            expectedImpact: action.impact,
            riskAssessment: action.risk,
            requiresApproval: true,
            suggestedApprover: action.suggestedApprover,
            evidenceRefs: action.evidenceRefs ?? [],
            actor: {
              id: "twin-orchestrator",
              type: "twin",
              roles: ["twin"],
            },
          }),
        })
      );
      if (govRes.ok) {
        const govBody = (await govRes.json().catch(() => ({}))) as Record<string, unknown>;
        if (typeof govBody.planId === "string" && govBody.planId.trim()) {
          governPlanId = govBody.planId.trim();
        } else if (typeof govBody.proposalId === "string" && govBody.proposalId.trim()) {
          governPlanId = govBody.proposalId.trim();
        }
        if (
          govBody.verdict === "allow" ||
          govBody.verdict === "require_approval" ||
          govBody.verdict === "deny"
        ) {
          governVerdict = govBody.verdict;
        }
        if (governVerdict === "deny") {
          status = "rejected";
        }
      }
    } catch (e) {
      console.error("Failed to prepare authoritative plan with Govern:", e);
    }
  }

  const proposal: Proposal = {
    id: governPlanId,
    action: {
      ...action,
      capabilityId: capabilityKey,
      requiresApproval: true,
    },
    status,
    createdAt: new Date().toISOString(),
    governPlanId,
    governVerdict,
    authority: "govern",
  };

  // 2. Project reference to MCP /invoke (read-only projection of Govern plan, never a second approval state)
  try {
    await env.MCP_CONNECTOR.fetch(
      new Request("http://internal/invoke", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-tenant-id": tenantId,
          "cf-worker": "twin-orchestrator",
        },
        body: JSON.stringify(
          mcpInvoke(tenantId, "proposal.create", {
            tenant_id: tenantId,
            proposal_id: proposal.id,
            govern_plan_id: governPlanId,
            authority: "govern",
            work_id: action.workId ?? null,
            goal_id: action.goalId ?? null,
            kpi_id: action.kpiId ?? null,
            capability_id: capabilityKey,
            account_id: action.accountId ?? null,
            type: action.type,
            target: action.target,
            reasoning: action.reasoning,
            impact: action.impact,
            risk: action.risk,
            requires_approval: true,
            suggested_approver: action.suggestedApprover,
          })
        ),
      })
    );
  } catch (e) {
    console.error("Failed to submit proposal projection to MCP:", e);
  }

  // 3. Queue pending Govern plan reference for async notification/routing
  if (env.PROPOSAL_QUEUE && status === "pending") {
    await env.PROPOSAL_QUEUE.send({
      proposal_id: proposal.id,
      govern_plan_id: governPlanId,
      authority: "govern",
      work_id: action.workId ?? null,
      goal_id: action.goalId ?? null,
      kpi_id: action.kpiId ?? null,
      capability_id: capabilityKey,
      action: action.type,
      target: action.target,
      urgency: action.suggestedApprover === "founder" ? "high" : "normal",
    });
  }

  return proposal;
}
