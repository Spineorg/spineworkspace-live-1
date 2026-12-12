/**
 * Continuity-scope separation.
 *
 * Auth is what keeps the three continuity scopes apart (ADR-2026-08-31-02/-03):
 * org, human and ai are governed scopes inside one Spine, not three stores. This
 * module turns a verified actor plus effective consent facts into a decision in
 * Govern's vocabulary. It does not execute, persist or approve anything; Govern
 * owns approval and the canonical Spine writer owns persistence.
 *
 * Rules, in order:
 *   1. Anything unresolved or malformed is `indeterminate`, which fails closed.
 *   2. A record in another tenant is `blocked`. Cross-tenant access is stop-ship.
 *   3. The scope decides who may ask: org by membership, human by ownership,
 *      ai only by an agent or host acting under a consent grant.
 *   4. Promotion between scopes is never implicit: it is `approval_required`.
 */

import type {
  ContinuityAccessDecision,
  ContinuityAccessRequest,
  ContinuityOperation,
  ContinuityScope,
  EffectiveActor,
  GovernanceOutcome,
} from "@spineworkspace/types";

const SCOPES: ReadonlySet<string> = new Set<ContinuityScope>(["org", "human", "ai"]);
const OPERATIONS: ReadonlySet<string> = new Set<ContinuityOperation>(["read", "write", "promote"]);

/** What an approval for a promotion must bind to, per the governance canon. */
const APPROVAL_BINDS = [
  "capability",
  "target",
  "payload",
  "evidence",
  "user",
  "delegation_chain",
  "policy_version",
  "run",
] as const;

/**
 * Consent scope a host or agent must hold, as an effective grant, to act on a
 * human's or an agent's continuity. Protocol vocabulary, not infrastructure.
 */
export function continuityConsentScope(scope: "human" | "ai", agentId?: string | null): string {
  return scope === "human" ? "continuity:human" : `continuity:ai:${agentId ?? ""}`;
}

type Verdict = { outcome: GovernanceOutcome; reason: string };

function verdict(outcome: GovernanceOutcome, reason: string): Verdict {
  return { outcome, reason };
}

function decideScope(
  actor: EffectiveActor,
  request: ContinuityAccessRequest,
  effectiveConsentScopes: ReadonlySet<string>
): Verdict {
  switch (request.scope) {
    case "org": {
      if (request.workspaceId || request.classification) {
        return verdict(
          "indeterminate",
          "Workspace and classification are not resolved by this authority; org access narrowed by them cannot be decided here"
        );
      }
      if (request.operation === "write") {
        return verdict(
          "indeterminate",
          "Org writes depend on a role policy that Govern owns; membership alone is not a write decision"
        );
      }
      return verdict("allowed", "Active membership in the record's tenant");
    }

    case "human": {
      const subject = request.subjectPrincipalId?.trim();
      if (!subject) {
        return verdict("indeterminate", "Human continuity requires the owning principal");
      }
      if (subject !== actor.principalId) {
        return verdict(
          "blocked",
          "Human continuity is private by default; it is not shared with another principal"
        );
      }
      if (actor.credentialKind === "session") {
        return verdict("allowed", "The owner is signed in");
      }
      return effectiveConsentScopes.has(continuityConsentScope("human"))
        ? verdict("allowed", "Acting for the owner under an effective consent grant")
        : verdict("approval_required", "No effective consent grant lets this host act on the owner's continuity");
    }

    case "ai": {
      const agentId = request.agentId?.trim();
      if (!agentId) {
        return verdict("indeterminate", "AI continuity requires the agent or run it belongs to");
      }
      if (actor.credentialKind === "session") {
        return verdict(
          "blocked",
          "AI continuity is exposed only to an authorized agent, host or run, not to a signed-in person"
        );
      }
      return effectiveConsentScopes.has(continuityConsentScope("ai", agentId))
        ? verdict("allowed", "Agent or host holds an effective consent grant for this continuity")
        : verdict("approval_required", "No effective consent grant covers this agent's continuity");
    }
  }
}

/**
 * Decide one continuity access. Never throws: an unexpected failure is
 * `indeterminate`, so a caller that forgets to handle errors still fails closed.
 */
export function decideContinuityAccess(
  actor: EffectiveActor,
  request: ContinuityAccessRequest,
  effectiveConsentScopes: ReadonlySet<string> = new Set()
): ContinuityAccessDecision {
  const base = {
    scope: request.scope,
    operation: request.operation,
    policyVersion: actor.policyVersion,
    tenantId: actor.tenantId,
    principalId: actor.principalId,
  };

  try {
    if (!SCOPES.has(request.scope) || !OPERATIONS.has(request.operation)) {
      return { ...base, outcome: "indeterminate", reason: "Unknown continuity scope or operation" };
    }

    const recordTenantId = request.recordTenantId?.trim();
    if (!recordTenantId) {
      return { ...base, outcome: "indeterminate", reason: "Every record must carry a tenant id" };
    }
    if (recordTenantId !== actor.tenantId) {
      return { ...base, outcome: "blocked", reason: "Record belongs to another tenant" };
    }

    const scoped = decideScope(actor, request, effectiveConsentScopes);

    if (scoped.outcome === "allowed" && request.operation === "promote") {
      return {
        ...base,
        outcome: "approval_required",
        reason: "Promotion between scopes is governed and explicit; nothing crosses implicitly",
        approvalBinding: {
          capability: "continuity.promote",
          target: {
            scope: request.scope,
            recordTenantId,
            agentId: request.agentId?.trim() || null,
          },
          boundTo: [...APPROVAL_BINDS],
        },
      };
    }

    return { ...base, ...scoped };
  } catch {
    return { ...base, outcome: "indeterminate", reason: "Decision could not be evaluated" };
  }
}
