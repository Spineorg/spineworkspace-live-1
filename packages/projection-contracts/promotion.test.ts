import { describe, expect, it } from "vitest";
import {
  PROMOTION_STATES,
  TRIAGE_OUTCOMES,
  canTransitionPromotion,
  isTriageOutcome,
  validateCaptureReceipt,
} from "./promotion";

describe("promotion contract", () => {
  it("keeps the triage outcome set closed", () => {
    expect(TRIAGE_OUTCOMES).toHaveLength(8);
    expect(isTriageOutcome("PROMOTION_QUEUE")).toBe(true);
    expect(isTriageOutcome("approve")).toBe(false);
  });

  it("walks candidate to promoted only through review", () => {
    expect(canTransitionPromotion("candidate", "promoted")).toBe(false);
    expect(canTransitionPromotion("candidate", "triaged")).toBe(true);
    expect(canTransitionPromotion("awaiting_review", "approved")).toBe(true);
    expect(canTransitionPromotion("approved", "promoted")).toBe(true);
  });

  it("treats rejected, superseded and revoked as terminal", () => {
    for (const state of ["rejected", "superseded", "revoked"] as const) {
      for (const to of PROMOTION_STATES) expect(canTransitionPromotion(state, to)).toBe(false);
    }
  });

  it("flags a capture receipt with a bad hash", () => {
    expect(
      validateCaptureReceipt({
        captureId: "c",
        payloadHash: "nope",
        sourceEventId: "e",
        idempotencyKey: "k",
        capturedAt: "t",
      })
    ).toBe("CAPTURE_PAYLOAD_HASH_INVALID");
  });
});
