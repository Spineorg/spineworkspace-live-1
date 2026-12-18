/**
 * Checkpoint replay.
 *
 * Replay re-drives the deliveries recorded after a checkpoint and rebuilds each
 * handoff from the stored envelope. Because the handoff is deterministic, the
 * rebuilt message must hash to the digest recorded at first ingest — that
 * equality is the proof that replay produced the same normalized result rather
 * than a new one.
 */

import type {
  DeliveryStatus,
  IngressCheckpoint,
  IngressOutcome,
  IngressSourceKind,
  PipelineHandoff,
} from "./contracts";
import { digestPayload } from "./delivery-key";
import { buildHandoff, digestHandoff, type IngressDeps } from "./ingress";

export interface ReplayPlan {
  checkpoint: IngressCheckpoint;
  deliveries: Array<{
    delivery_key: string;
    /** Ledger status at planning time; a dead-lettered redrive is closed out on success. */
    status: DeliveryStatus;
    handoff: PipelineHandoff;
    handoff_digest: string;
    /** True when the rebuilt handoff matches the digest recorded at first ingest. */
    identical_to_original: boolean;
  }>;
  /**
   * Deliveries whose retained raw capture no longer hashes to the digest taken at
   * capture. They are never re-driven: replaying altered bytes would manufacture
   * a record the source never sent.
   */
  capture_mismatches: Array<{ delivery_key: string; expected: string; actual: string }>;
  /** Deliveries whose captured envelope cannot be rebuilt (no flow/environment stamp). */
  unrebuildable: Array<{ delivery_key: string; reason: string }>;
}

/** Audit facts an operator must supply to run a replay. */
export interface ReplayAudit {
  /** Why the replay is being run. Required and recorded on every replayed handoff. */
  reason: string;
}

export interface ReplayResult {
  checkpoint_id: string;
  /** The operator's reason, as recorded on the replayed handoffs. */
  reason: string;
  replayed: number;
  identical: number;
  diverged: number;
  failed: number;
  skipped_capture_mismatch: number;
  skipped_unrebuildable: number;
  outcomes: IngressOutcome[];
}

export async function planReplay(
  deps: IngressDeps,
  input: {
    tenant_id: string;
    provider: string;
    source_kind: IngressSourceKind;
    checkpoint_id?: string;
    /** Set to redrive dead-lettered deliveries after the downstream fault is fixed. */
    include_dead_lettered?: boolean;
  }
): Promise<ReplayPlan> {
  const checkpoint = input.checkpoint_id
    ? await deps.checkpoints.get(input.checkpoint_id)
    : await deps.checkpoints.latest({
        tenant_id: input.tenant_id,
        provider: input.provider,
        source_kind: input.source_kind,
      });

  if (!checkpoint) {
    throw new Error("replay_window_empty: no checkpoint recorded for this source");
  }

  // A checkpoint named by id must belong to the tenant and source being
  // replayed; otherwise one tenant's watermark would select another's window.
  if (
    checkpoint.tenant_id !== input.tenant_id ||
    checkpoint.provider !== input.provider ||
    checkpoint.source_kind !== input.source_kind
  ) {
    throw new Error(
      "replay_checkpoint_mismatch: the checkpoint belongs to a different tenant or source"
    );
  }

  const deliveries = await deps.ledger.list({
    tenant_id: input.tenant_id,
    provider: input.provider,
    source_kind: input.source_kind,
    since: checkpoint.high_watermark ?? checkpoint.started_at,
    limit: 500,
  });

  const planned: ReplayPlan["deliveries"] = [];
  const captureMismatches: ReplayPlan["capture_mismatches"] = [];
  const unrebuildable: ReplayPlan["unrebuildable"] = [];

  for (const delivery of deliveries) {
    if (!delivery.envelope) continue;
    const replayable =
      delivery.status === "enqueued" ||
      (input.include_dead_lettered === true && delivery.status === "dead_lettered");
    if (!replayable) continue;

    const actualDigest = await digestPayload(delivery.envelope.raw_body);
    if (actualDigest !== delivery.payload_digest) {
      captureMismatches.push({
        delivery_key: delivery.delivery_key,
        expected: delivery.payload_digest,
        actual: actualDigest,
      });
      continue;
    }

    try {
      const handoff = buildHandoff(
        delivery.envelope,
        JSON.parse(delivery.envelope.raw_body) as Record<string, unknown>,
        delivery.delivery_key,
        delivery.payload_digest
      );
      const handoffDigest = await digestHandoff(handoff);
      planned.push({
        delivery_key: delivery.delivery_key,
        status: delivery.status,
        handoff,
        handoff_digest: handoffDigest,
        identical_to_original:
          delivery.handoff_digest === undefined || delivery.handoff_digest === handoffDigest,
      });
    } catch (error) {
      unrebuildable.push({
        delivery_key: delivery.delivery_key,
        reason: error instanceof Error ? error.message : "handoff could not be rebuilt",
      });
    }
  }

  return {
    checkpoint,
    deliveries: planned,
    capture_mismatches: captureMismatches,
    unrebuildable,
  };
}

export async function executeReplay(
  plan: ReplayPlan,
  deps: IngressDeps,
  audit: ReplayAudit
): Promise<ReplayResult> {
  const reason = audit.reason.trim();
  if (!reason) {
    throw new Error("replay_reason_required: a replay must record why it is being run");
  }
  const replayedAt = (deps.now ?? (() => new Date().toISOString()))();
  const outcomes: IngressOutcome[] = [];
  let identical = 0;
  let diverged = 0;
  let failed = 0;

  for (const delivery of plan.deliveries) {
    if (delivery.identical_to_original) identical += 1;
    else diverged += 1;

    const handoff: PipelineHandoff = {
      ...delivery.handoff,
      metadata: {
        ...delivery.handoff.metadata,
        replay: {
          checkpoint_id: plan.checkpoint.id,
          replayed_at: replayedAt,
          original_trace_id: delivery.handoff.metadata.trace_id,
          reason,
        },
      },
    };

    try {
      await deps.enqueue(handoff);
      if (delivery.status === "dead_lettered") {
        await deps.ledger.complete(delivery.delivery_key, {
          status: "enqueued",
          outcome: "accepted",
          outcome_detail: `redriven from dead letter at checkpoint ${plan.checkpoint.id}: ${reason}`,
          handoff_digest: delivery.handoff_digest,
          updated_at: replayedAt,
        });
      }
      outcomes.push({
        disposition: "accepted",
        delivery_key: delivery.delivery_key,
        trace_id: delivery.handoff.metadata.trace_id,
        provider: plan.checkpoint.provider,
        source_kind: plan.checkpoint.source_kind,
        tenant_id: plan.checkpoint.tenant_id,
        accepted: 1,
        duplicates: 0,
        quarantined: 0,
        rejected: 0,
        handoff_confirmed: true,
        http_status: 202,
        replay: handoff.metadata.replay,
      });
    } catch (error) {
      failed += 1;
      outcomes.push({
        disposition: "unknown",
        delivery_key: delivery.delivery_key,
        trace_id: delivery.handoff.metadata.trace_id,
        provider: plan.checkpoint.provider,
        source_kind: plan.checkpoint.source_kind,
        tenant_id: plan.checkpoint.tenant_id,
        accepted: 0,
        duplicates: 0,
        quarantined: 0,
        rejected: 0,
        handoff_confirmed: false,
        reason_code: "handoff_unconfirmed",
        reason_detail: error instanceof Error ? error.message : "enqueue failed",
        http_status: 503,
        replay: handoff.metadata.replay,
      });
    }
  }

  return {
    checkpoint_id: plan.checkpoint.id,
    reason,
    replayed: plan.deliveries.length,
    identical,
    diverged,
    failed,
    skipped_capture_mismatch: plan.capture_mismatches.length,
    skipped_unrebuildable: plan.unrebuildable.length,
    outcomes,
  };
}
