/**
 * Handoff State Machine — transitionTo() helper
 *
 * Validates state transitions against ALLOWED_TRANSITIONS,
 * persists to D1, and rejects invalid transitions with 409.
 *
 * Phase 5 Task 21
 * Requirements: 6.1, 6.2, 6.3, 6.4
 */

import { isValidTransition, ALLOWED_TRANSITIONS, type HandoffState } from "@spineworkspace/types";
import { mapHandoffToContinuityRun, type ContinuityRunStage } from "./handoff-to-continuity-run";

export interface TransitionResult {
  success: boolean;
  package_id: string;
  from_state: HandoffState;
  to_state: HandoffState;
  error?: string;
}

/**
 * Minimal Fetcher shape for the Pipeline service binding. `intelligence` has
 * NO direct canonical Neon write authority (G-20 invariant); the ContinuityRun
 * advance is routed through the Pipeline canonical-write authority.
 */
export interface ContinuityRunAdvanceContext {
  /** Pipeline service binding (Cloudflare Fetcher). */
  pipeline: { fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> };
  /** The ContinuityRun this handoff drives. */
  runId: string;
  /** Tenant scope for the x-tenant-id header. */
  tenantId: string;
  /** Actor recorded on the stage_history entry. */
  actor?: string;
  /** The stage the run is currently in (used for CANCELLED, which preserves it). */
  currentStage?: ContinuityRunStage;
}

/**
 * Advance the linked ContinuityRun to the stage implied by a handoff transition
 * (Canon 6.1 §19, G-20 / FEAT-004).
 *
 * ADDITIVE, NON-BLOCKING side-effect: it runs AFTER the handoff state change is
 * validated and persisted to D1, and it NEVER changes the TransitionResult. The
 * target stage is derived by the PURE mapping in handoff-to-continuity-run.ts;
 * the actual canonical write is routed through the Pipeline
 * (POST /v1/spine/continuity-run/advance -> ContinuityRunCanonicalWriter), so
 * intelligence does not write the canonical Spine directly and the
 * Capability -> Govern -> Hermes separation stays intact. Any failure is
 * swallowed (logged) so continuity tracking can never break a valid handoff.
 */
export async function advanceContinuityRun(
  ctx: ContinuityRunAdvanceContext,
  fromState: HandoffState,
  toState: HandoffState,
  reason?: string
): Promise<void> {
  try {
    const advance = mapHandoffToContinuityRun(fromState, toState, {
      actor: ctx.actor ?? "handoff_state_machine",
      reason,
      currentStage: ctx.currentStage,
    });

    await ctx.pipeline.fetch("https://pipeline/v1/spine/continuity-run/advance", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-tenant-id": ctx.tenantId,
      },
      body: JSON.stringify({
        run_id: ctx.runId,
        stage: advance.current_stage,
        actor: advance.stage_history_entry.actor,
        outcome: advance.stage_history_entry.outcome,
        metadata: {
          ...advance.stage_history_entry.metadata,
          continuity_run_status: advance.status,
        },
      }),
    });
  } catch (err) {
    // Additive side-effect only: never let continuity tracking break a handoff.
    console.error(
      JSON.stringify({
        event: "continuity_run_advance_failed",
        run_id: ctx.runId,
        from_state: fromState,
        to_state: toState,
        error: (err as Error)?.message,
      })
    );
  }
}

/**
 * Transition a handoff package to a new state.
 * Validates the transition, persists state + log entry to D1.
 * Returns error with current state if transition is invalid.
 */
export async function transitionTo(
  db: D1Database,
  packageId: string,
  toState: HandoffState,
  actor: string,
  reason?: string,
  /**
   * OPTIONAL, additive (G-20 / FEAT-004): when supplied, the linked
   * ContinuityRun is advanced to the mapped stage through the Pipeline as a
   * non-blocking side-effect. Omitting it preserves the exact prior behaviour.
   */
  continuityRun?: ContinuityRunAdvanceContext
): Promise<TransitionResult> {
  // 1. Get current state
  const pkg = await db
    .prepare("SELECT state FROM handoff_packages WHERE package_id = ?")
    .bind(packageId)
    .first<{ state: string }>();

  if (!pkg) {
    return {
      success: false,
      package_id: packageId,
      from_state: "PROPOSED" as HandoffState, // placeholder
      to_state: toState,
      error: `Package ${packageId} not found`,
    };
  }

  const fromState = pkg.state as HandoffState;

  // 2. Validate transition
  if (!isValidTransition(fromState, toState)) {
    return {
      success: false,
      package_id: packageId,
      from_state: fromState,
      to_state: toState,
      error: `Invalid transition: ${fromState} → ${toState}. Allowed from ${fromState}: ${getAllowedTargets(fromState).join(", ")}`,
    };
  }

  const now = new Date().toISOString();
  const logId = crypto.randomUUID();

  // 3. Persist state change + log entry (atomic batch)
  const batch = [
    db
      .prepare("UPDATE handoff_packages SET state = ?, updated_at = ? WHERE package_id = ?")
      .bind(toState, now, packageId),
    db
      .prepare(
        "INSERT INTO handoff_state_log (id, package_id, from_state, to_state, actor, reason, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
      )
      .bind(logId, packageId, fromState, toState, actor, reason || null, now),
  ];

  await db.batch(batch);

  // 4. Structured log
  console.log(
    JSON.stringify({
      event: "handoff_state_transition",
      package_id: packageId,
      from_state: fromState,
      to_state: toState,
      actor,
      reason: reason || null,
      timestamp: now,
    })
  );

  // 5. Additive side-effect (G-20): advance the linked ContinuityRun through the
  // Pipeline canonical-write authority. This runs AFTER the handoff is committed
  // and never affects the TransitionResult returned below.
  if (continuityRun) {
    await advanceContinuityRun(continuityRun, fromState, toState, reason);
  }

  return {
    success: true,
    package_id: packageId,
    from_state: fromState,
    to_state: toState,
  };
}

function getAllowedTargets(state: HandoffState): HandoffState[] {
  const targets = [...(ALLOWED_TRANSITIONS[state] || [])];
  if (state !== "CANCELLED") targets.push("CANCELLED");
  return [...new Set(targets)];
}
