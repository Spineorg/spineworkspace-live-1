/**
 * Authority lineage guards — shared across gateway, intelligence, and web BFF.
 *
 * Confidence, proposal IDs, handoff IDs, and model-claimed roles never confer
 * execution authority. Only distinct canonical approval artifacts may authorize
 * consequential action.
 */

export class AuthorityLineageError extends Error {
  constructor(
    readonly code:
      | "proposal_id_as_approval"
      | "missing_approval_lineage"
      | "untrusted_role_claim"
      | "confidence_not_authority",
    message: string
  ) {
    super(message);
    this.name = "AuthorityLineageError";
  }
}

/** proposal_id must never substitute for approval_id. */
export function assertDistinctApprovalLineage(
  approvalId: string | null | undefined,
  proposalId: string
): void {
  if (!approvalId || approvalId.trim() === "") {
    throw new AuthorityLineageError(
      "missing_approval_lineage",
      "Approval-required execution cannot proceed without a canonical approval artifact"
    );
  }
  if (approvalId === proposalId) {
    throw new AuthorityLineageError(
      "proposal_id_as_approval",
      "proposal_id cannot masquerade as approval_id"
    );
  }
}

export function isProposalIdMasqueradingAsApproval(
  approvalId: string | null | undefined,
  proposalId: string
): boolean {
  return Boolean(approvalId && approvalId === proposalId);
}

/**
 * Trusted server roles win; request/model-supplied privileged roles are ignored.
 * Returns the highest trusted role available, never a fabricated claim.
 */
export function resolveTrustedRole(
  trustedRoles: readonly string[],
  _requestedRole?: string | null
): string | null {
  if (!trustedRoles.length) return null;
  const normalized = trustedRoles.map((r) => r.toLowerCase());
  const priority = ["owner", "admin", "founder", "manager", "member", "viewer"];
  for (const role of priority) {
    const idx = normalized.indexOf(role);
    if (idx >= 0) return trustedRoles[idx]!;
  }
  return trustedRoles[0] ?? null;
}

/** Confidence scores affect triage ranking only — they never grant authority. */
export function triagePriorityFromConfidence(score: number): "low" | "medium" | "high" | "urgent" {
  if (score >= 0.85) return "urgent";
  if (score >= 0.7) return "high";
  if (score >= 0.5) return "medium";
  return "low";
}

export function mintApprovalArtifactId(): string {
  return `apr_${crypto.randomUUID()}`;
}
