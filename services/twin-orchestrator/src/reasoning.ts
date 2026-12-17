import { redactBeforeInference } from "../../../packages/context-contracts/src/active-context";
import type { Env, TwinContext, Reasoning } from "./types";

export interface CollaborationBriefInput {
  topic?: string;
  participants?: string[];
  decisions?: string[];
  commitments?: string[];
  risks?: string[];
  open_questions?: string[];
  evidence_refs?: string[];
  cross_domain_conflicts?: Array<{
    account_id: string;
    domains_involved: string[];
    conflict_type: string;
    summary: string;
    resolution_recommendation: string;
  }>;
}

export async function reasonAboutContext(
  context: TwinContext,
  env: Env,
  tenantId: string,
  options?: {
    collaborationBrief?: CollaborationBriefInput;
  }
): Promise<Reasoning> {
  const brief = (options?.collaborationBrief ?? context.collaborationBrief) as CollaborationBriefInput | undefined;
  const conflicts = brief?.cross_domain_conflicts ?? [];

  const collabSection = brief
    ? `\n\n=== STRUCTURED COLLABORATION BRIEF ===
Topic: ${brief.topic ?? "Cross-domain collaboration"}
Participants: ${(brief.participants ?? []).join(", ")}
Decisions: ${(brief.decisions ?? []).join("; ") || "None"}
Commitments: ${(brief.commitments ?? []).join("; ") || "None"}
Cross-Domain Risks & Conflicts:
${
  conflicts.length > 0
    ? conflicts
        .map(
          (c) =>
            `- [CONFLICT on ${c.account_id}] (${c.conflict_type}): ${c.summary}. Recommended handling: ${c.resolution_recommendation}`
        )
        .join("\n")
    : (brief.risks ?? []).join("; ") || "None"
}
Open Questions: ${(brief.open_questions ?? []).join("; ") || "None"}
Evidence References: ${(brief.evidence_refs ?? []).join(", ") || "None"}`
    : "";

  // Twin does NOT run inference directly. It delegates to Intelligence worker
  // using the pre-redacted, typed-budgeted ActiveContextBundle representation.
  const inferenceContextBlock =
    context.renderedInferenceContext ??
    JSON.stringify(redactBeforeInference(context).redacted, null, 2);

  const systemPrompt = `You are the Twin Cognitive Orchestrator.

You observe governed ActiveContextBundle state across 6 typed sections and reason about what should happen next.
You do NOT execute actions directly. You reason and propose governed actions linked to Work, Goals, KPIs, and Capabilities.

Current context summary:
- Time: ${context.timestamp}
- Pending signals: ${context.signals.length}
- Pending proposals: ${context.proposals.length}
- Time triggers: ${JSON.stringify(context.timeTriggers)}

Respond with JSON:
{
  "observations": ["string"],
  "risks": ["string"],
  "suggestedActions": [
    {
      "type": "memory_update|signal_review|objective_check|governance_action|act_dispatch",
      "target": "what this action targets",
      "reasoning": "why this matters",
      "impact": "expected outcome",
      "risk": "what could go wrong",
      "requiresApproval": true|false,
      "suggestedApprover": "founder|governance_bot|auto",
      "workId": "optional workId",
      "goalId": "optional goalId",
      "kpiId": "optional kpiId",
      "capabilityId": "optional capabilityId",
      "accountId": "optional accountId"
    }
  ],
  "priority": "critical|high|normal|low"
}`;

  const response = await env.INTELLIGENCE.fetch(
    new Request("http://internal/v1/test/rag", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-tenant-id": tenantId,
        "x-work-id": String((context.assembled?.workRoot as Record<string, unknown>)?.workId || ""),
        "x-service-auth": env.SERVICE_SECRET || "",
        "cf-worker": "twin-orchestrator",
      },
      body: JSON.stringify({
        question: `Analyze this governed system state and suggest next actions:\n${inferenceContextBlock}${collabSection}\n\nRespond with JSON matching this schema:\n${systemPrompt}`,
        tier: "balanced",
      }),
    })
  );

  if (!response.ok) {
    return {
      observations: ["Intelligence worker unavailable"],
      risks: ["Cannot reason about current state"],
      suggestedActions: [],
      priority: "normal",
    };
  }

  const result: any = await response.json();

  try {
    const content =
      result.data?.response || result.data?.content || result.content || result.response || "{}";
    const parsed = JSON.parse(content);
    const workRoot = (context.assembled?.workRoot ?? {}) as Record<string, unknown>;
    const businessContext = (context.assembled?.businessContext ?? {}) as Record<string, unknown>;
    const selection = (context.assembled?.selection ?? {}) as Record<string, unknown>;

    const conflictObservations = conflicts.map(
      (c) => `[Cross-Domain Conflict on ${c.account_id}]: ${c.summary} (Involved: ${c.domains_involved.join(", ")})`
    );
    const conflictRisks = conflicts.map(
      (c) => `Cross-domain friction on ${c.account_id}: ${c.resolution_recommendation}`
    );

    return {
      observations: [...conflictObservations, ...(parsed.observations || [])],
      risks: [...conflictRisks, ...(parsed.risks || [])],
      suggestedActions: (parsed.suggestedActions || []).map((a: any, i: number) => {
        const actionAccountId =
          a.accountId ||
          (typeof workRoot.accountId === "string"
            ? workRoot.accountId
            : typeof selection.entityId === "string"
              ? selection.entityId
              : undefined);

        const matchingConflict = conflicts.find((c) => c.account_id === actionAccountId);
        const actionReasoning = matchingConflict
          ? `${a.reasoning || ""} [Cross-domain conflict detected: ${matchingConflict.summary}. Handling recommendation: ${matchingConflict.resolution_recommendation}]`.trim()
          : (a.reasoning || "");

        const isConsequential = a.type === "act_dispatch" || a.type === "governance_action";

        return {
          id: `action-${Date.now()}-${i}`,
          type: a.type || "governance_action",
          target: a.target || "unknown",
          reasoning: actionReasoning,
          impact: a.impact || "",
          risk: a.risk || "",
          requiresApproval: isConsequential || Boolean(matchingConflict) || (a.requiresApproval ?? true),
          suggestedApprover: a.suggestedApprover || "founder",
          workId: a.workId || (typeof workRoot.workId === "string" ? workRoot.workId : undefined),
          goalId: a.goalId || (typeof businessContext.goalId === "string" ? businessContext.goalId : undefined),
          kpiId: a.kpiId,
          capabilityId: a.capabilityId,
          accountId: actionAccountId,
          evidenceRefs: brief?.evidence_refs ?? a.evidenceRefs,
          conflictRefs: matchingConflict ? [matchingConflict.conflict_type] : undefined,
          handlingRecommendation: matchingConflict ? matchingConflict.resolution_recommendation : undefined,
        };
      }),
      priority: conflicts.length > 0 ? "high" : (parsed.priority || "normal"),
    };
  } catch (_e) {
    return {
      observations: ["Failed to parse reasoning"],
      risks: ["AI response malformed"],
      suggestedActions: [],
      priority: "low",
    };
  }
}
