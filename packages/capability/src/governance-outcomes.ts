/** The Capability Fabric owns this vocabulary. Public projections preserve it;
 * observing one of these values does not authorize execution. Keep this leaf
 * free of dependencies so published contracts can bundle it safely. */
export const GOVERNANCE_DECISION_OUTCOMES = [
  "allowed", "denied", "approval_required", "bounded_delegation", "blocked",
] as const;

export type GovernanceDecisionOutcome = typeof GOVERNANCE_DECISION_OUTCOMES[number];

export function isGovernanceDecisionOutcome(value: unknown): value is GovernanceDecisionOutcome {
  return GOVERNANCE_DECISION_OUTCOMES.some(outcome => outcome === value);
}
