/**
 * Outcome Ingestion API
 *
 * POST /api/v1/handoff/outcome
 * Accepts execution results from customer agents, validates,
 * transitions state, and emits return-loop events.
 *
 * Phase 6 Task 24
 * Requirements: 7.1, 7.2, 7.3, 7.4, 7.8
 */

import { z } from "zod";
import { transitionTo, type ContinuityRunAdvanceContext } from "./state-machine";
import type { HandoffState } from "@spineworkspace/types";
import { verifyOutcome } from "@spineworkspace/capability";

export const OutcomeEventSchema = z.object({
  handoff_id: z.string().uuid(),
  status: z.enum(["success", "failure", "partial"]),
  evidence: z.array(
    z.object({
      kind: z.string(),
      url: z.string().optional(),
      details: z.record(z.string(), z.unknown()).optional(),
    })
  ),
  source: z.string().min(1),
  idempotency_key: z.string().min(1),
  occurred_at: z.string().datetime(),
});

export type OutcomeEvent = z.infer<typeof OutcomeEventSchema>;

export interface OutcomeIngestionEnv {
  D1: D1Database;
  MEMORY_PROMOTE?: { send(message: unknown): Promise<void | QueueSendResponse> };
  /**
   * G-20 runtime binding: the Pipeline service binding. When present, a
   * successful handoff transition ALSO advances the associated ContinuityRun
   * stage through the Pipeline canonical-write authority — best-effort and
   * non-fatal. Intelligence never writes the canonical Spine directly.
   */
  PIPELINE?: { fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response> };
}

export interface OutcomeResult {
  status: number;
  body: {
    package_state?: HandoffState;
    memory_proposal_id?: string;
    verification?: string;
    error?: string;
  };
}

export async function ingestOutcome(
  event: OutcomeEvent,
  tenantId: string,
  env: OutcomeIngestionEnv
): Promise<OutcomeResult> {
  const { handoff_id, status, evidence, source, idempotency_key, occurred_at } = event;
  const now = new Date().toISOString();

  // 1. Check idempotency — same key = no duplicate transition
  const existing = await env.D1.prepare("SELECT id FROM outcome_events WHERE idempotency_key = ?")
    .bind(idempotency_key)
    .first();

  if (existing) {
    // Return current state without re-processing
    const pkg = await env.D1.prepare("SELECT state FROM handoff_packages WHERE package_id = ?")
      .bind(handoff_id)
      .first<{ state: string }>();
    return {
      status: 200,
      body: { package_state: (pkg?.state || "UNKNOWN") as HandoffState },
    };
  }

  // 2. Verify package exists and belongs to tenant
  const pkg = await env.D1.prepare(
    "SELECT package_id, tenant_id, state, continuity_run_id, run_id, payload_json, created_at FROM handoff_packages WHERE package_id = ?"
  )
    .bind(handoff_id)
    .first<{
      package_id: string;
      tenant_id: string;
      state: string;
      continuity_run_id?: string;
      run_id?: string;
      payload_json?: string;
      created_at?: string;
    }>();

  if (!pkg) {
    return { status: 404, body: { error: "Handoff package not found" } };
  }
  if (pkg.tenant_id !== tenantId) {
    return { status: 404, body: { error: "Handoff package not found" } };
  }

  // 3. Determine target state
  const targetState: HandoffState = status === "success" ? "COMPLETED" : "FAILED";

  // 4. Transition state — advancing the linked ContinuityRun through the
  // Pipeline canonical-write authority when a run is linked (G-20). The
  // advance is best-effort and non-fatal: transitionTo never lets a
  // ContinuityRun failure fail the handoff.
  const runId = pkg.continuity_run_id ?? pkg.run_id;
  const continuityRun: ContinuityRunAdvanceContext | undefined =
    env.PIPELINE && runId ? { pipeline: env.PIPELINE, runId, tenantId, actor: source } : undefined;
  const transition = await transitionTo(
    env.D1,
    handoff_id,
    targetState,
    source,
    `outcome_${status}`,
    continuityRun
  );
  if (!transition.success) {
    return { status: 409, body: { error: transition.error } };
  }

  // 5. Persist outcome event
  const outcomeId = crypto.randomUUID();
  await env.D1.prepare(
    `INSERT INTO outcome_events (id, package_id, status, evidence_json, source, idempotency_key, occurred_at, received_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      outcomeId,
      handoff_id,
      status,
      JSON.stringify(evidence),
      source,
      idempotency_key,
      occurred_at,
      now
    )
    .run();

  // 5b. Verify — outcome_event → observe actual state → expected vs actual.
  // Only a reconciled verdict earns verified_at; unverifiable or contradicted
  // reports stay unverified. Best-effort: a verifier failure withholds proof,
  // it never blocks outcome ingestion.
  let verificationState = "unverifiable";
  try {
    const verification = await verifyOutcome(
      env.D1,
      tenantId,
      pkg,
      { status, evidence },
      pkg.created_at ?? occurred_at,
      now
    );
    verificationState = verification.state;
    if (verification.verifiedAt) {
      await env.D1.prepare("UPDATE outcome_events SET verified_at = ? WHERE id = ?")
        .bind(verification.verifiedAt, outcomeId)
        .run();
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        event: "outcome_verification_failed",
        handoff_id,
        error: String(err),
        timestamp: now,
      })
    );
  }

  // 6. Emit memory promotion event (execution_memory proposal)
  let memoryProposalId: string | undefined;
  if (env.MEMORY_PROMOTE) {
    memoryProposalId = crypto.randomUUID();
    try {
      await env.MEMORY_PROMOTE.send({
        type: "execution_memory",
        proposal_id: memoryProposalId,
        handoff_id,
        outcome_status: status,
        evidence,
        source,
        tenant_id: tenantId,
        occurred_at,
        emitted_at: now,
      });
    } catch (err) {
      console.error(
        JSON.stringify({
          event: "memory_promote_send_failed",
          handoff_id,
          error: String(err),
          timestamp: now,
        })
      );
      memoryProposalId = undefined;
    }
  }

  // 7. Structured log
  console.log(
    JSON.stringify({
      event: "outcome_ingested",
      handoff_id,
      status,
      target_state: targetState,
      source,
      idempotency_key,
      memory_proposal_id: memoryProposalId,
      verification_state: verificationState,
      timestamp: now,
    })
  );

  return {
    status: 200,
    body: {
      package_state: targetState,
      memory_proposal_id: memoryProposalId,
      verification: verificationState,
    },
  };
}
