import { describe, expect, it } from "vitest";
import { governanceConsoleCounts, parseGovernanceConsoleEvidence, type GovernanceConsoleEvidence } from "./governance-console";
const scope = { tenantId: "tenant", workspaceId: "workspace", principalId: "actor" };
function fixture(): GovernanceConsoleEvidence {
  const rows: GovernanceConsoleEvidence["rows"] = [{ planId: "xpl_fixture", capabilityId: "email.send", risk: "medium", requestedAt: "2026-11-10T12:00:00Z",
    correlationId: "correlation-fixture", policyDecision: "approval_required", policySnapshotId: "policy-fixture",
    outcome: { scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId }, execution_plan_id: "xpl_fixture", governance_decision_id: "decision-fixture", plan_hash: "a".repeat(64), decision: null, history: [], execution: null, complete: false } }];
  return { version: "governance-console.v1", scope, view: "audit", asOf: "2026-11-10T12:00:00Z", rows, truncated: false, counts: governanceConsoleCounts(rows) };
}
describe("Governance console public boundary", () => {
  it("rebuilds a safe projection and strips private owner fields", () => {
    const value = fixture();
    const result = parseGovernanceConsoleEvidence({ ...value, approval_token: "secret", rows: [{ ...value.rows[0], normalizedInput: "private" }] }, scope, "audit");
    expect(result).toEqual(value); expect(JSON.stringify(result)).not.toMatch(/private|secret|approval_token/);
  });
  it.each(["tenantId", "workspaceId", "principalId"] as const)("rejects an incorrect %s", field => {
    expect(parseGovernanceConsoleEvidence({ ...fixture(), scope: { ...scope, [field]: "foreign" } }, scope)).toBeNull();
  });
  it("rejects inflated verification counts, wrong view, duplicate plans and fabricated completion", () => {
    const value = fixture();
    expect(parseGovernanceConsoleEvidence({ ...value, counts: { ...value.counts, independentlyVerified: 1 } }, scope)).toBeNull();
    expect(parseGovernanceConsoleEvidence(value, scope, "traces")).toBeNull();
    expect(parseGovernanceConsoleEvidence({ ...value, rows: [value.rows[0], value.rows[0]] }, scope)).toBeNull();
    expect(parseGovernanceConsoleEvidence({ ...value, rows: [{ ...value.rows[0], outcome: { ...value.rows[0].outcome, complete: true } }] }, scope)).toBeNull();
  });
  it.each(["allowed", "denied", "approval_required", "bounded_delegation", "blocked"] as const)("retains the owner decision %s without inventing approval or execution", policyDecision => {
    const value = fixture(), rows = value.rows.map(row => ({ ...row, policyDecision }));
    const counts = { ...value.counts, policyBlocked: Number(policyDecision === "blocked"), awaitingReview: Number(policyDecision === "approval_required") };
    const result = parseGovernanceConsoleEvidence({ ...value, rows, counts }, scope);
    expect(result?.rows[0].policyDecision).toBe(policyDecision);
    expect(result?.counts).toEqual(counts);
    expect(result?.counts.approved).toBe(0); expect(result?.counts.rejected).toBe(0); expect(result?.counts.claimed).toBe(0);
  });
  it("rejects a fabricated policy outcome instead of weakening the owner vocabulary", () => {
    const value = fixture(); expect(parseGovernanceConsoleEvidence({ ...value, rows: [{ ...value.rows[0], policyDecision: "automatically_safe" }] }, scope)).toBeNull();
  });
  it("requires a real bounded policy and history in the policy view", () => {
    const value = { ...fixture(), view: "policies", rows: [], counts: governanceConsoleCounts([]) };
    expect(parseGovernanceConsoleEvidence(value, scope)).toBeNull();
    expect(parseGovernanceConsoleEvidence({ ...value, policy: { source: "default", id: "policy", version: "1", hash: "a".repeat(64), approvalRiskThreshold: "medium",
      approvalReversibilities: ["irreversible"], blockedCapabilityIds: [], approverRoles: ["Owner", "Admin"], decisionTtlSeconds: 900, evidenceRequirements: ["expected_effects"] }, policyChanges: [] }, scope)?.policy?.source).toBe("default");
  });
});
