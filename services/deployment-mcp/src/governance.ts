/**
 * Governance pre-check — "No consequential capability invocation may bypass
 * Governance." Deployment is consequential by definition; rollback and any
 * production deployment are approval-class.
 *
 * The decision outcome union is owned by the Capability Fabric
 * (packages/capability) — this seam consumes it and normalizes
 * non-allowed/non-approval outcomes to blocked (this boundary has no
 * bounded-delegation machinery).
 */

import type { GovernanceDecisionOutcome } from "@spineworkspace/capability";

export interface GovernanceDecision {
  /** Canonical union member — normalized to allowed/approval_required/blocked at this seam. */
  outcome: GovernanceDecisionOutcome;
  reason: string;
  approvalToken?: string;
}

const CANONICAL_OUTCOMES: readonly string[] = [
  "allowed",
  "denied",
  "approval_required",
  "bounded_delegation",
  "blocked",
];

interface EnvLike {
  GOVERN?: Fetcher;
}

export function deploymentRiskClass(
  capability: string,
  environment: string | undefined
): "high" | "critical" {
  if (capability === "deployment.rollback") return "critical";
  if (environment === "production") return "critical";
  return "high";
}

/**
 * Resolve a governance decision through the govern service.
 * Fails CLOSED: if GOVERN is unavailable, consequential deployments block.
 */
export async function resolveGovernance(
  env: EnvLike,
  args: {
    actorId: string;
    actorType: string;
    tenantId: string;
    workspaceId: string;
    capability: string;
    environment?: string;
    risk: "high" | "critical";
  }
): Promise<GovernanceDecision> {
  if (!env.GOVERN) {
    return { outcome: "blocked", reason: "GOVERN binding unavailable — deployment fails closed" };
  }
  try {
    const res = await env.GOVERN.fetch("https://govern/api/v1/decide", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-actor-id": args.actorId,
        "x-actor-type": args.actorType,
        "x-tenant-id": args.tenantId,
        "x-workspace-id": args.workspaceId,
      },
      body: JSON.stringify({
        capability: args.capability,
        risk: args.risk,
        context: { environment: args.environment },
      }),
    });
    if (!res.ok) {
      return { outcome: "blocked", reason: `govern returned ${res.status}` };
    }
    const body = (await res.json().catch(() => ({}))) as {
      outcome?: string;
      reason?: string;
      approvalToken?: string;
    };
    const outcome = body.outcome;
    if (!CANONICAL_OUTCOMES.includes(outcome as GovernanceDecisionOutcome)) {
      return { outcome: "blocked", reason: "govern returned unknown outcome" };
    }
    // Capability Fabric owns the full union; this boundary normalizes
    // denied/bounded_delegation to blocked (fail-closed at the seam).
    if (outcome === "denied" || outcome === "bounded_delegation") {
      return { outcome: "blocked", reason: body.reason ?? `govern outcome: ${outcome}` };
    }
    return { outcome: outcome as GovernanceDecisionOutcome, reason: body.reason ?? "", approvalToken: body.approvalToken };
  } catch (e: any) {
    return { outcome: "blocked", reason: `govern unreachable: ${String(e?.message ?? e)}` };
  }
}
