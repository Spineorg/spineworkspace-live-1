import { describe, expect, it } from "vitest";
import {
  assertDistinctApprovalLineage,
  isProposalIdMasqueradingAsApproval,
  mintApprovalArtifactId,
  resolveTrustedRole,
  triagePriorityFromConfidence,
  AuthorityLineageError,
} from "./authority-lineage";

describe("authority-lineage", () => {
  it("rejects proposal_id masquerading as approval_id", () => {
    expect(() => assertDistinctApprovalLineage("prop-1", "prop-1")).toThrow(AuthorityLineageError);
    expect(isProposalIdMasqueradingAsApproval("prop-1", "prop-1")).toBe(true);
  });

  it("rejects null approval lineage", () => {
    expect(() => assertDistinctApprovalLineage(null, "prop-1")).toThrow(/canonical approval/i);
  });

  it("accepts distinct approval artifact", () => {
    expect(() => assertDistinctApprovalLineage("apr_abc", "prop-1")).not.toThrow();
  });

  it("ignores requested role in favor of trusted roles", () => {
    expect(resolveTrustedRole(["member"], "Founder")).toBe("member");
    expect(resolveTrustedRole(["owner", "member"], "Founder")).toBe("owner");
  });

  it("maps confidence to triage priority without granting authority", () => {
    expect(triagePriorityFromConfidence(0.9)).toBe("urgent");
    expect(triagePriorityFromConfidence(0.4)).toBe("low");
  });

  it("mints approval ids with apr_ prefix", () => {
    expect(mintApprovalArtifactId()).toMatch(/^apr_/);
  });
});
