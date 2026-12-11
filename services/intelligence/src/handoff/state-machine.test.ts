/**
 * Handoff state-machine ContinuityRun side-effect tests — G-20 (FEAT-004)
 *
 * Proves that transitionTo():
 *   - still validates + persists to D1 exactly as before (result unchanged);
 *   - when a ContinuityRun context is supplied, advances the run through the
 *     PIPELINE binding (NOT a direct Neon write) as an additive side-effect;
 *   - never lets a ContinuityRun advance failure break a valid handoff.
 */

import { describe, it, expect, vi } from "vitest";
import { transitionTo } from "./state-machine";

// ─── Fakes ────────────────────────────────────────────────────────────────

function makeD1(currentState: string | null) {
  const batch = vi.fn().mockResolvedValue([]);
  const db = {
    prepare: (_sql: string) => ({
      bind: (..._args: unknown[]) => ({
        first: async () => (currentState === null ? null : { state: currentState }),
      }),
    }),
    batch,
  };
  return { db: db as unknown as D1Database, batch };
}

function makePipeline() {
  const calls: Array<{ url: string; init: RequestInit; body: any }> = [];
  const pipeline = {
    fetch: async (input: RequestInfo | URL, init?: RequestInit) => {
      const body = init?.body ? JSON.parse(init.body as string) : undefined;
      calls.push({ url: String(input), init: init ?? {}, body });
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    },
  };
  return { pipeline, calls };
}

// ─── Tests ────────────────────────────────────────────────────────────────

describe("transitionTo — ContinuityRun advance side-effect (G-20)", () => {
  it("preserves handoff validation + result when no ContinuityRun context is given", async () => {
    const { db, batch } = makeD1("PROPOSED");
    const result = await transitionTo(db, "pkg-1", "APPROVED", "user-1", "ok");

    expect(result.success).toBe(true);
    expect(result.from_state).toBe("PROPOSED");
    expect(result.to_state).toBe("APPROVED");
    // D1 persistence still happens (state update + log entry).
    expect(batch).toHaveBeenCalledOnce();
  });

  it("rejects an invalid transition and does NOT advance the ContinuityRun", async () => {
    const { db } = makeD1("COMPLETED");
    const { pipeline, calls } = makePipeline();

    const result = await transitionTo(db, "pkg-1", "EXECUTING", "user-1", undefined, {
      pipeline,
      runId: "run-1",
      tenantId: "tenant-1",
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain("Invalid transition");
    expect(calls).toHaveLength(0); // no canonical advance on invalid transitions
  });

  it("routes the ContinuityRun advance through the PIPELINE binding after a valid transition", async () => {
    const { db } = makeD1("APPROVED");
    const { pipeline, calls } = makePipeline();

    const result = await transitionTo(db, "pkg-1", "EXECUTING", "twin", "auto", {
      pipeline,
      runId: "run-1",
      tenantId: "tenant-1",
      actor: "twin",
    });

    expect(result.success).toBe(true);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toContain("/v1/spine/continuity-run/advance");
    expect((calls[0].init.headers as any)["x-tenant-id"]).toBe("tenant-1");
    // EXECUTING maps to the "execution" stage.
    expect(calls[0].body.run_id).toBe("run-1");
    expect(calls[0].body.stage).toBe("execution");
    expect(calls[0].body.metadata.continuity_run_status).toBe("in_progress");
    expect(calls[0].body.metadata.handoff_to_state).toBe("EXECUTING");
  });

  it("does NOT change the handoff result when the ContinuityRun advance fails", async () => {
    const { db } = makeD1("APPROVED");
    const failingPipeline = {
      fetch: async () => {
        throw new Error("pipeline unreachable");
      },
    };

    const result = await transitionTo(db, "pkg-1", "EXECUTING", "twin", undefined, {
      pipeline: failingPipeline,
      runId: "run-1",
      tenantId: "tenant-1",
    });

    // Handoff still succeeds despite the additive side-effect failing.
    expect(result.success).toBe(true);
    expect(result.to_state).toBe("EXECUTING");
  });

  it("preserves the current stage for a CANCELLED transition", async () => {
    const { db } = makeD1("EXECUTING");
    const { pipeline, calls } = makePipeline();

    await transitionTo(db, "pkg-1", "CANCELLED", "user-1", "aborted", {
      pipeline,
      runId: "run-1",
      tenantId: "tenant-1",
      currentStage: "execution",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].body.stage).toBe("execution");
    expect(calls[0].body.metadata.continuity_run_status).toBe("cancelled");
  });
});
