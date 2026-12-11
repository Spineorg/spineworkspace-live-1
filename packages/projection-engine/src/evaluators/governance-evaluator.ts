import type { GovernanceDecisionOutcome } from "@spineworkspace/capability";

import type { LegacyProjectionRequest } from "../types";

/**
 * Governance state projection.
 *
 * This is a *display* projection of policy state for the Workbench surface, so
 * a user can see which actions are open and which will need approval before
 * they choose one. It is not an authorization and never becomes one.
 *
 * The binding decision is made by the Governance service against an immutable
 * execution plan, in the canonical three-outcome vocabulary reused here:
 * allowed | approval_required | blocked. This evaluator deliberately does not
 * define a vocabulary of its own, and where it is unsure it projects the
 * stricter state, never the more permissive one.
 */

export interface GovernanceStateProjection {
  capability_id: string;
  /** Projected policy state, in the canonical Governance vocabulary. */
  decision: GovernanceDecisionOutcome;
  reason: string;
  approver?: string;
  /** Always false: a projection is never an authorization to act. */
  authoritative: false;
}

interface TenantGovernancePolicy {
  denied_capabilities: string[];
  approval_required_capabilities: string[];
  require_approval_for_financial: boolean;
  /** When true, anything not explicitly opened projects as approval_required. */
  approval_required_by_default: boolean;
  default_approver: string | null;
}

interface ProjectedCapability {
  id: string;
  status?: string;
  category?: string;
  requires_approval?: boolean;
}

export class GovernanceEvaluator {
  constructor(private env: unknown) {}

  async evaluate(
    capabilities: ProjectedCapability[],
    request: LegacyProjectionRequest
  ): Promise<GovernanceStateProjection[]> {
    if (capabilities.length === 0) return [];

    const policy = await this.getTenantGovernancePolicy(request.tenant_id);
    return capabilities.map((capability) => this.projectCapability(capability, policy));
  }

  private projectCapability(
    capability: ProjectedCapability,
    policy: TenantGovernancePolicy
  ): GovernanceStateProjection {
    if (policy.denied_capabilities.includes(capability.id)) {
      return {
        capability_id: capability.id,
        decision: "denied",
        reason: "capability_blocked_by_policy",
        authoritative: false,
      };
    }

    // A capability whose connection is not healthy cannot resolve, so the
    // Workbench shows it as blocked rather than inviting an attempt.
    if (capability.status === "degraded" || capability.status === "unavailable") {
      return {
        capability_id: capability.id,
        decision: "blocked",
        reason: `connection_${capability.status}`,
        authoritative: false,
      };
    }

    if (
      policy.approval_required_capabilities.includes(capability.id) ||
      capability.requires_approval === true ||
      (capability.category === "financial" && policy.require_approval_for_financial) ||
      policy.approval_required_by_default
    ) {
      return {
        capability_id: capability.id,
        decision: "approval_required",
        reason: "policy_requires_approval",
        approver: policy.default_approver ?? undefined,
        authoritative: false,
      };
    }

    return {
      capability_id: capability.id,
      decision: "allowed",
      reason: "no_policy_constraint",
      authoritative: false,
    };
  }

  /**
   * Reads the tenant's stored policy. When no snapshot is available the
   * projection falls back to the stricter stance — every capability shows as
   * needing approval — rather than to a permissive default that would tell a
   * user an action is open when Governance has not said so.
   */
  private async getTenantGovernancePolicy(tenantId: string): Promise<TenantGovernancePolicy> {
    const db = (this.env as { DB?: D1LikeDatabase } | null)?.DB;
    if (!db) return STRICT_FALLBACK_POLICY;

    try {
      const row = await db
        .prepare(
          `SELECT snapshot_json FROM governance_policy_snapshots
            WHERE tenant_id = ?
            ORDER BY created_at DESC
            LIMIT 1`
        )
        .bind(tenantId)
        .first<{ snapshot_json: string }>();

      if (!row?.snapshot_json) return STRICT_FALLBACK_POLICY;

      const snapshot = JSON.parse(row.snapshot_json) as {
        blockedCapabilityIds?: string[];
        approvalCapabilityIds?: string[];
        approverRoles?: string[];
      };

      return {
        denied_capabilities: snapshot.blockedCapabilityIds ?? [],
        approval_required_capabilities: snapshot.approvalCapabilityIds ?? [],
        require_approval_for_financial: true,
        approval_required_by_default: false,
        default_approver: snapshot.approverRoles?.[0] ?? null,
      };
    } catch {
      return STRICT_FALLBACK_POLICY;
    }
  }
}

const STRICT_FALLBACK_POLICY: TenantGovernancePolicy = {
  denied_capabilities: [],
  approval_required_capabilities: [],
  require_approval_for_financial: true,
  // With no snapshot, nothing is projected as freely allowed.
  approval_required_by_default: true,
  default_approver: null,
};

interface D1LikeDatabase {
  prepare(query: string): {
    bind(...values: unknown[]): {
      first<T>(): Promise<T | null>;
    };
  };
}
