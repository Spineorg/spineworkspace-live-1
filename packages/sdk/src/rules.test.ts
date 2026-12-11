import { describe, expect, it } from "vitest";
import { canPrepare, decisionStep, requiresHumanApproval } from "./rules";
import type { HandoffState } from "./workbench-types";

describe("decisionStep", () => {
  it("reads a proposal before any package exists", () => {
    expect(decisionStep({ proposal: { executable: true } }).step).toBe("proposed");
    expect(decisionStep({ proposal: { executable: false } })).toMatchObject({
      step: "not_executable",
      terminal: true,
      needsHumanDecision: false,
    });
  });

  it.each<[HandoffState, string, boolean, boolean]>([
    ["PROPOSED", "awaiting_approval", true, false],
    ["APPROVED", "approved", false, false],
    ["EXECUTING", "in_progress", false, false],
    ["AWAITING_OUTCOME", "awaiting_verification", false, false],
    ["COMPLETED", "verified", false, true],
    ["FAILED", "failed", false, true],
    ["CANCELLED", "dismissed", false, true],
  ])("maps %s to %s", (state, step, needsHumanDecision, terminal) => {
    expect(decisionStep({ handoffState: state })).toMatchObject({ step, needsHumanDecision, terminal });
  });

  it("never reports Verified from a host report alone", () => {
    expect(decisionStep({ handoffState: "AWAITING_OUTCOME" }).label).toBe("Awaiting verification");
  });

  it("lets the package state win over the proposal", () => {
    expect(decisionStep({ proposal: { executable: true }, handoffState: "APPROVED" }).label).toBe("Approved");
  });
});

describe("canPrepare and requiresHumanApproval", () => {
  it("requires an executable proposal with a prepare body", () => {
    expect(canPrepare({ executable: true, prepare_body: { capabilities: ["a"], action: { kind: "k", target: "t", params: {} }, work: { id: "w" } } })).toBe(true);
    expect(canPrepare({ executable: true, prepare_body: null })).toBe(false);
    expect(canPrepare({ executable: false, prepare_body: null })).toBe(false);
  });

  it("asks for approval only while a package is PROPOSED", () => {
    expect(requiresHumanApproval("PROPOSED")).toBe(true);
    expect(requiresHumanApproval("APPROVED")).toBe(false);
  });
});
