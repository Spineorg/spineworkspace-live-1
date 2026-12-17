import type { Env, Proposal, TwinContext } from "./types";

export interface DomainAgentActivation {
  domainAgentId: string;
  domain: string;
  activatedBy: "tenant_policy" | "signal_scope" | "role_department" | "entity_scope";
  priority: "high" | "normal";
  signalRefs: string[];
}

const DOMAIN_CLUSTER_MAP: Record<string, string[]> = {
  revenue: ["sales", "marketing", "revops", "revenue"],
  account_success: ["customer_success", "account_success"],
  product_service: ["engineering", "product", "support", "product_service"],
  operations: ["finance", "revops", "operations"],
  internal: ["people", "legal", "executive", "internal"],
};

const CANONICAL_DOMAIN_AGENT_CATALOG: ReadonlyArray<{
  domainAgentId: string;
  domain: string;
  departments: readonly string[];
  keywords: RegExp;
}> = [
  // ── 13 Canonical Business Domains ──
  {
    domainAgentId: "domain:executive",
    domain: "executive",
    departments: ["executive", "founder", "leadership", "board"],
    keywords: /\b(arr|mrr|runway|burn|ebitda|board|investor|strategy)\b/i,
  },
  {
    domainAgentId: "domain:sales",
    domain: "sales",
    departments: ["sales", "commercial", "growth"],
    keywords: /\b(deal|pipeline|opportunity|lead|quote|expansion|upsell|win_rate)\b/i,
  },
  {
    domainAgentId: "domain:revops",
    domain: "revops",
    departments: ["revops", "revenue_operations"],
    keywords: /\b(forecast|quota|attainment|territory|pipeline_coverage)\b/i,
  },
  {
    domainAgentId: "domain:customer_success",
    domain: "customer_success",
    departments: ["customer_success", "cs", "account_management", "renewals", "tam"],
    keywords: /\b(renewal|churn|nrr|grr|adoption|health_score|onboarding|qbr|champion)\b/i,
  },
  {
    domainAgentId: "domain:support",
    domain: "support",
    departments: ["support", "service", "helpdesk"],
    keywords: /\b(ticket|sla|csat|first_response|resolution_time|backlog)\b/i,
  },
  {
    domainAgentId: "domain:marketing",
    domain: "marketing",
    departments: ["marketing", "demand", "content"],
    keywords: /\b(campaign|cac|mql|sql|attribution|impressions|funnel)\b/i,
  },
  {
    domainAgentId: "domain:finance",
    domain: "finance",
    departments: ["finance", "accounting", "billing", "treasury"],
    keywords: /\b(invoice|payment|dunning|ar_aging|cash|collections|margin)\b/i,
  },
  {
    domainAgentId: "domain:operations",
    domain: "operations",
    departments: ["operations", "bizops", "procurement"],
    keywords: /\b(process|cycle_time|throughput|vendor|procurement|efficiency)\b/i,
  },
  {
    domainAgentId: "domain:product",
    domain: "product",
    departments: ["product", "design", "ux"],
    keywords: /\b(feature|adoption|roadmap|spec|backlog|engagement|dau|mau)\b/i,
  },
  {
    domainAgentId: "domain:engineering",
    domain: "engineering",
    departments: ["engineering", "devops", "sre", "tech"],
    keywords: /\b(incident|deploy|sprint|bug|latency|uptime|mttr|repository|pr)\b/i,
  },
  {
    domainAgentId: "domain:people",
    domain: "people",
    departments: ["people", "hr", "talent", "recruiting"],
    keywords: /\b(hiring|attrition|headcount|engagement|comp_band|employee)\b/i,
  },
  {
    domainAgentId: "domain:legal",
    domain: "legal",
    departments: ["legal", "compliance", "regulatory"],
    keywords: /\b(contract|clause|obligation|nda|terms|compliance|audit)\b/i,
  },
  {
    domainAgentId: "domain:platform",
    domain: "platform",
    departments: ["platform", "infrastructure", "it", "ecosystem"],
    keywords: /\b(connector|mcp|integration|health|sync|capability|token)\b/i,
  },

  // ── Canonical Domain Clusters (Backward-Compatibility) ──
  {
    domainAgentId: "domain:revenue",
    domain: "revenue",
    departments: ["sales", "marketing", "growth", "revenue", "commercial"],
    keywords: /\b(deal|pipeline|arr|mrr|opportunity|lead|campaign|quote|expansion|upsell)\b/i,
  },
  {
    domainAgentId: "domain:account_success",
    domain: "account_success",
    departments: ["customer_success", "cs", "account_management", "renewals", "tam"],
    keywords: /\b(renewal|churn|nrr|grr|adoption|health_score|onboarding|qbr|champion)\b/i,
  },
  {
    domainAgentId: "domain:product_service",
    domain: "product_service",
    departments: ["engineering", "product", "support", "service", "sre", "devops"],
    keywords: /\b(incident|ticket|sla|csat|deploy|sprint|bug|outage|feature|latency)\b/i,
  },
  {
    domainAgentId: "domain:internal",
    domain: "internal",
    departments: ["hr", "people", "legal", "compliance", "executive", "founder", "leadership"],
    keywords: /\b(contract|clause|obligation|hiring|attrition|board|governance|policy)\b/i,
  },

  // ── Personal Boundary (Private Workspace Boundary) ──
  {
    domainAgentId: "domain:personal",
    domain: "personal",
    departments: ["personal", "individual"],
    keywords: /\b(personal|focus|calendar|habit|my_tasks)\b/i,
  },
];

/**
 * Dynamically resolves which domain agents should be activated for ANY user and tenant
 * based on tenant-allowed domains, user role/department, and active signal/entity evidence.
 * Zero hardcoded customer or founder assumptions.
 */
export function resolveActiveDomainAgents(params: {
  allowedDomains?: string[];
  role?: string;
  department?: string;
  signals?: Array<Record<string, unknown>>;
  entityType?: string;
}): DomainAgentActivation[] {
  const allowedSet =
    params.allowedDomains && params.allowedDomains.length > 0
      ? new Set(params.allowedDomains.map((d) => d.toLowerCase()))
      : null;

  const deptLower = (params.department ?? "").toLowerCase();
  const roleLower = (params.role ?? "").toLowerCase();
  const activations: DomainAgentActivation[] = [];

  const isClusterDomain = (domain: string): boolean => {
    return domain in DOMAIN_CLUSTER_MAP;
  };

  const isDomainPermitted = (domain: string): boolean => {
    const domainLower = domain.toLowerCase();
    if (!allowedSet || allowedSet.has("*")) {
      // When unrestricted, use the 13 canonical domains + personal boundary (suppress duplicate cluster aliases)
      return !isClusterDomain(domainLower);
    }
    // When tenant explicitly allows a domain, check exact match
    return allowedSet.has(domainLower);
  };

  for (const entry of CANONICAL_DOMAIN_AGENT_CATALOG) {
    // Enforce tenant entitlement boundary if allowedDomains is specified
    if (!isDomainPermitted(entry.domain)) {
      continue;
    }

    const matchingSignalRefs: string[] = [];
    for (const sig of params.signals ?? []) {
      const sigText = JSON.stringify(sig);
      const sigDomain = typeof sig.domain === "string" ? sig.domain.toLowerCase() : "";
      if (sigDomain === entry.domain || entry.keywords.test(sigText)) {
        matchingSignalRefs.push(String(sig.evidenceId ?? sig.id ?? sig.sourceRef ?? "sig"));
      }
    }

    const matchesDepartment = entry.departments.some(
      (d) => deptLower.includes(d) || roleLower.includes(d)
    );

    if (matchingSignalRefs.length > 0) {
      activations.push({
        domainAgentId: entry.domainAgentId,
        domain: entry.domain,
        activatedBy: "signal_scope",
        priority: "high",
        signalRefs: matchingSignalRefs,
      });
    } else if (matchesDepartment) {
      activations.push({
        domainAgentId: entry.domainAgentId,
        domain: entry.domain,
        activatedBy: "role_department",
        priority: "normal",
        signalRefs: [],
      });
    } else if (allowedSet && allowedSet.has(entry.domain)) {
      activations.push({
        domainAgentId: entry.domainAgentId,
        domain: entry.domain,
        activatedBy: "tenant_policy",
        priority: "normal",
        signalRefs: [],
      });
    }
  }

  return activations;
}

export async function coordinateDomainAgents(
  context: TwinContext,
  env: Env,
  tenantId: string,
  options: { allowedDomains?: string[]; role?: string; department?: string } = {}
): Promise<DomainAgentActivation[]> {
  const policy = (context.assembled?.policy ?? {}) as Record<string, unknown>;
  const selection = (context.assembled?.selection ?? {}) as Record<string, unknown>;
  const activations = resolveActiveDomainAgents({
    allowedDomains: options.allowedDomains,
    role: options.role ?? (typeof policy.role === "string" ? policy.role : undefined),
    department:
      options.department ?? (typeof policy.department === "string" ? policy.department : undefined),
    signals: (context.signals ?? []) as Array<Record<string, unknown>>,
    entityType: typeof selection.entityType === "string" ? selection.entityType : undefined,
  });

  if (env.COORDINATION_QUEUE && activations.length > 0) {
    for (const act of activations) {
      await env.COORDINATION_QUEUE.send({
        tenant_id: tenantId,
        domain_agent_id: act.domainAgentId,
        domain: act.domain,
        activated_by: act.activatedBy,
        priority: act.priority,
        signal_refs: act.signalRefs,
        timestamp: context.timestamp,
      });
    }
  }

  return activations;
}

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

export async function dispatchApproved(proposals: Proposal[], env: Env): Promise<string[]> {
  const dispatched: string[] = [];

  for (const proposal of proposals) {
    // Only dispatch proposals that have recorded an authoritative approval (never self-approved twin-auto)
    if (
      proposal.status === "approved" &&
      proposal.approvedBy &&
      proposal.approvedBy !== "twin-auto" &&
      env.ACT_QUEUE
    ) {
      // Direct dispatch to act queue carrying authoritative Govern plan reference
      await env.ACT_QUEUE.send({
        proposal_id: proposal.id,
        govern_plan_id: proposal.governPlanId ?? proposal.id,
        work_id: proposal.action.workId ?? null,
        goal_id: proposal.action.goalId ?? null,
        kpi_id: proposal.action.kpiId ?? null,
        capability_id: proposal.action.capabilityId ?? proposal.action.target,
        type: proposal.action.type,
        target: proposal.action.target,
        reasoning: proposal.action.reasoning,
      });
      dispatched.push(proposal.id);
    }
  }

  return dispatched;
}

export async function monitorOutcomes(
  dispatchedIds: string[],
  env: Env,
  tenantId: string
): Promise<void> {
  // Check act queue / MCP for completion status
  for (const id of dispatchedIds) {
    try {
      const status = await env.MCP_CONNECTOR.fetch(
        new Request("http://internal/invoke", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-tenant-id": tenantId,
            "cf-worker": "twin-orchestrator",
          },
          body: JSON.stringify(
            mcpInvoke(tenantId, "proposal.status", {
              tenant_id: tenantId,
              proposal_id: id,
            })
          ),
        })
      );
      const result: any = await status.json();

      if (result.status === "completed") {
        // Propose memory update (does NOT write directly)
        await env.PROPOSAL_QUEUE.send({
          type: "memory_update",
          source: "twin_outcome",
          data: {
            proposal_id: id,
            outcome: result.outcome,
            timestamp: new Date().toISOString(),
          },
        });
      } else if (result.status === "failed") {
        // Escalate
        await env.PROPOSAL_QUEUE.send({
          type: "escalation",
          source: "twin_monitor",
          data: {
            proposal_id: id,
            error: result.error,
            requires_founder_attention: true,
          },
        });
      }
    } catch (e) {
      console.error(`Failed to monitor proposal ${id}:`, e);
    }
  }
}
