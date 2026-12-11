/**
 * Pure fold: event log -> RunEvidenceView. No I/O, deterministic.
 *
 * Duplicate event_ids are ignored (at-least-once append is safe). Events that
 * cannot be applied are recorded in `anomalies`, never silently dropped.
 */

import { projectState } from "./state-map";
import {
  EVIDENCE_SCHEMA_VERSION,
  type AttemptRecord,
  type ContinuityRunStage,
  type RunEvidenceEvent,
  type RunEvidenceView,
} from "./types";

export function foldEvents(events: readonly RunEvidenceEvent[]): RunEvidenceView | null {
  const ordered = [...events].sort((a, b) => a.seq - b.seq || a.at.localeCompare(b.at));
  const seen = new Set<string>();
  let view: RunEvidenceView | null = null;
  let stage: ContinuityRunStage = "intent";

  for (const event of ordered) {
    if (seen.has(event.event_id)) continue;
    seen.add(event.event_id);

    if (event.type === "run.accepted") {
      if (view) {
        view.anomalies.push(`duplicate run.accepted ignored (seq ${event.seq})`);
        continue;
      }
      view = {
        schema_version: EVIDENCE_SCHEMA_VERSION,
        run_id: event.run_id,
        accepted: event.payload,
        logical_state: "accepted",
        state_changed_at: event.at,
        current_attempt_id: null,
        attempts: [],
        latest_checkpoint: null,
        proposal_ids: [],
        approval_refs: [],
        receipt_refs: [],
        errors: [],
        missing_evidence: [],
        anomalies: [],
        last_seq: event.seq,
        projection: { continuity_status: "in_progress", continuity_stage: "intent", work_status_hint: null },
      };
      continue;
    }

    if (!view) {
      // Cannot attribute an event to a run that was never accepted.
      return null;
    }
    view.last_seq = Math.max(view.last_seq, event.seq);

    switch (event.type) {
      case "state.changed": {
        if (event.payload.from !== view.logical_state) {
          view.anomalies.push(
            `state.changed from ${event.payload.from} but run was ${view.logical_state} (seq ${event.seq})`
          );
        }
        view.previous_state = view.logical_state;
        view.logical_state = event.payload.to;
        view.state_changed_at = event.at;
        break;
      }
      case "attempt.started": {
        const record: AttemptRecord = { ...event.payload, state: "started" };
        view.attempts.push(record);
        view.current_attempt_id = record.attempt_id;
        break;
      }
      case "attempt.finished": {
        const attempt = view.attempts.find((a) => a.attempt_id === event.payload.attempt_id);
        if (!attempt) {
          view.anomalies.push(`attempt.finished for unknown attempt ${event.payload.attempt_id}`);
          break;
        }
        const { outcome, attempt_id: _id, ...rest } = event.payload;
        Object.assign(attempt, rest, { state: outcome });
        if (view.current_attempt_id === attempt.attempt_id) view.current_attempt_id = null;
        if (attempt.error) view.errors.push(attempt.error);
        break;
      }
      case "checkpoint.saved":
        view.latest_checkpoint = event.payload;
        break;
      case "proposal.emitted":
        if (!view.proposal_ids.includes(event.payload.proposal_id)) {
          view.proposal_ids.push(event.payload.proposal_id);
        }
        break;
      case "approval.linked":
        view.approval_refs.push(event.payload);
        break;
      case "receipt.linked":
        view.receipt_refs.push(event.payload);
        break;
      case "evidence.missing":
        view.missing_evidence.push(event.payload);
        break;
      case "error.recorded":
        view.errors.push(event.payload);
        break;
      case "resume.requested":
        break;
    }

    const projected = projectState(view.logical_state, stage);
    stage = projected.stage;
    view.projection = {
      continuity_status: projected.status,
      continuity_stage: projected.stage,
      work_status_hint: projected.work_hint,
    };
  }

  return view;
}
