/** A pre-dispatch stop is distinct from a provider outcome. Never releases its claim. */
export interface ExecutionRefusal {
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly executionId: string;
  readonly executionPlanId: string;
  readonly governanceDecisionId: string;
  readonly planHash: string;
  readonly reason: "execution_authority_revoked" | "execution_authority_unavailable" | "decision_expired" | "approval_token_rejected" | "tool_capability_mismatch";
  readonly refusedAt: string;
  readonly providerDispatched: false;
  readonly requiresNewPlan: true;
}
