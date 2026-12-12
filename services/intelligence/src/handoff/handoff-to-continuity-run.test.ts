/**
 * handoff-to-continuity-run mapping tests — G-20 (FEAT-004)
 *
 * Proves the PURE mapping from handoff transitions to ContinuityRun
 * stage/status/stage_history entries is deterministic and canon-aligned.
 * No I/O, no canonical writes.
 */

import { describe, it, expect } from "vitest";
import type { HandoffState } from "@spineworkspace/types";
import { mapHandoffToContinuityRun } from "./handoff-to-continuity-run";

const FIXED = "2026-09-11T00:00:00.000Z";

describe("mapHandoffToContinuityRun (G-20)", () => {
  it("maps PROPOSED -> capability_selection / in_progress", () => {
    const a = mapHandoffToContinuityRun("APPROVED", "PROPOSED", { occurredAt: FIXED });
    expect(a.current_stage).toBe("capability_selection");
    expect(a.status).toBe("in_progress");
  });

  it("maps APPROVED -> governance / in_progress", () => {
    const a = mapHandoffToContinuityRun("PROPOSED", "APPROVED", { occurredAt: FIXED });
    expect(a.current_stage).toBe("governance");
    expect(a.status).toBe("in_progress");
  });

  it("maps EXECUTING -> execution / in_progress", () => {
    const a = mapHandoffToContinuityRun("APPROVED", "EXECUTING", { occurredAt: FIXED });
    expect(a.current_stage).toBe("execution");
    expect(a.status).toBe("in_progress");
  });

  it("maps AWAITING_OUTCOME -> outcome / in_progress (ack != done)", () => {
    const a = mapHandoffToContinuityRun("EXECUTING", "AWAITING_OUTCOME", { occurredAt: FIXED });
    expect(a.current_stage).toBe("outcome");
    expect(a.status).toBe("in_progress");
  });

  it("maps COMPLETED -> verification / completed", () => {
    const a = mapHandoffToContinuityRun("AWAITING_OUTCOME", "COMPLETED", { occurredAt: FIXED });
    expect(a.current_stage).toBe("verification");
    expect(a.status).toBe("completed");
  });

  it("maps FAILED -> execution / failed", () => {
    const a = mapHandoffToContinuityRun("EXECUTING", "FAILED", { occurredAt: FIXED });
    expect(a.current_stage).toBe("execution");
    expect(a.status).toBe("failed");
  });

  it("maps CANCELLED -> cancelled and preserves the current stage when supplied", () => {
    const a = mapHandoffToContinuityRun("EXECUTING", "CANCELLED", {
      occurredAt: FIXED,
      currentStage: "execution",
    });
    expect(a.status).toBe("cancelled");
    expect(a.current_stage).toBe("execution");
  });

  it("CANCELLED without a current stage falls back to a defined stage (never throws)", () => {
    const a = mapHandoffToContinuityRun("PROPOSED", "CANCELLED", { occurredAt: FIXED });
    expect(a.status).toBe("cancelled");
    expect(a.current_stage).toBe("capability_selection");
  });

  it("distinct handoff states map to distinct stages (ack != done invariant)", () => {
    const states: HandoffState[] = [
      "PROPOSED",
      "APPROVED",
      "EXECUTING",
      "AWAITING_OUTCOME",
      "COMPLETED",
    ];
    const stages = states.map(
      (s) => mapHandoffToContinuityRun("PROPOSED", s, { occurredAt: FIXED }).current_stage
    );
    expect(new Set(stages).size).toBe(stages.length);
  });

  it("records provenance + timestamp + actor in the stage_history entry", () => {
    const a = mapHandoffToContinuityRun("APPROVED", "EXECUTING", {
      occurredAt: FIXED,
      actor: "twin",
      reason: "auto-dispatch",
    });
    expect(a.stage_history_entry.entered_at).toBe(FIXED);
    expect(a.stage_history_entry.actor).toBe("twin");
    expect(a.stage_history_entry.stage).toBe("execution");
    expect(a.stage_history_entry.outcome).toBe("EXECUTING");
    expect(a.stage_history_entry.metadata).toMatchObject({
      handoff_from_state: "APPROVED",
      handoff_to_state: "EXECUTING",
      reason: "auto-dispatch",
    });
  });

  it("defaults actor to handoff_state_machine and timestamp to a valid ISO string", () => {
    const a = mapHandoffToContinuityRun("PROPOSED", "APPROVED");
    expect(a.stage_history_entry.actor).toBe("handoff_state_machine");
    expect(() => new Date(a.stage_history_entry.entered_at).toISOString()).not.toThrow();
  });
});
