import { describe, expect, it, vi } from "vitest";
import { createCanonicalApprovalRecord, requireExecutionApprovalLineage } from "./approval-lineage";
import { createTestProposal } from "./proposal.test-helpers";

function mockEnv(approvalId: string | null) {
  const run = vi.fn().mockResolvedValue({ success: true });
  const prepare = vi.fn((sql: string) => ({
    bind: vi.fn(() => ({
      first: vi.fn().mockResolvedValue(
        sql.includes("execution_packages") ? { approval_id: approvalId } : null
      ),
      run,
    })),
  }));
  return { D1: { prepare } as any, run, prepare };
}

describe("approval-lineage", () => {
  it("creates distinct approval_id from proposal_id", async () => {
    const env = mockEnv(null);
    const proposal = createTestProposal();
    const record = await createCanonicalApprovalRecord(env as any, proposal, "reviewer-1");
    expect(record.approval_id).toMatch(/^apr_/);
    expect(record.approval_id).not.toBe(proposal.id);
    expect(env.prepare).toHaveBeenCalled();
  });

  it("rejects proposal_id masquerading as approval_id at execution", async () => {
    const env = mockEnv("proposal-001");
    const proposal = createTestProposal({ id: "proposal-001" });
    await expect(requireExecutionApprovalLineage(env as any, proposal)).rejects.toMatchObject({
      code: "proposal_id_as_approval",
    });
  });

  it("accepts distinct canonical approval lineage", async () => {
    const env = mockEnv("apr_distinct");
    const proposal = createTestProposal({ id: "proposal-001" });
    await expect(requireExecutionApprovalLineage(env as any, proposal)).resolves.toBe(
      "apr_distinct"
    );
  });
});
