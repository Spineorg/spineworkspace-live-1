/**
 * Continuity grounding → Fortress audit bridge (G-10 × G-15).
 *
 * When an AI-continuity item is FORMED against business context, or later
 * INVALIDATED because that context moved, that is a governed, auditable event.
 * This module emits a Fortress decision-trace for each, reusing the FEAT-002
 * append-writer (`appendFortressRecord`) and the grounding contract
 * (`assessGrounding`).
 *
 * It is PURE + dependency-injected: callers pass the `FortressStore`; nothing
 * here talks to a live database. It emits a rationale SUMMARY only — never raw
 * model chain-of-thought (FROZEN INVARIANT, matches ADR-2026-09-08-01).
 *
 * The bridge does NOT promote or merge the continuity item into canonical org
 * truth; it only records that a formation/invalidation happened. Governed
 * promotion remains the only cross-scope path (see memory-promoter.ts).
 */

import {
  assessGrounding,
  type BusinessContextRef,
  type CurrentBusinessContext,
  type GroundingAssessment,
} from "./grounding.js";
import {
  appendFortressRecord,
  type FortressStore,
  type FortressSubjectKey,
} from "./fortress-writer.js";
import type { FortressActor, FortressRecord } from "./fortress.js";

/** Identity of the continuity item an audit record is about. */
export interface ContinuityItemRef {
  /** The continuity object id (e.g. the CouchDB `_id`). */
  readonly continuityObjectId: string;
  /** Tenant that owns the audit stream. */
  readonly tenantId: string;
  /** Optional workspace scoping. */
  readonly workspaceId?: string;
  /** Optional Work/run refs the item participates in. */
  readonly workId?: string;
  readonly runId?: string;
}

function subjectKeyOf(item: ContinuityItemRef): FortressSubjectKey {
  return {
    tenantId: item.tenantId,
    workId: item.workId,
    runId: item.runId,
  };
}

function contextSnapshotRefs(ref: BusinessContextRef): string[] {
  return ref.contextSnapshotId ? [ref.contextSnapshotId] : [];
}

function evidenceRefsOf(ref: BusinessContextRef): string[] {
  const refs: string[] = [];
  if (ref.objectiveId) refs.push(`objective:${ref.objectiveId}`);
  if (ref.goalId) refs.push(`goal:${ref.goalId}`);
  for (const kpi of ref.kpiRefs ?? []) refs.push(`kpi:${kpi}`);
  return refs;
}

/**
 * Emit a Fortress `decisions` record capturing that a continuity item was
 * FORMED against a business-context binding. `rationaleSummary` is a summary of
 * why the item was formed — never raw reasoning tokens.
 */
export async function emitContinuityFormationTrace(args: {
  store: FortressStore;
  item: ContinuityItemRef;
  actor: FortressActor;
  formedAgainst: BusinessContextRef;
  rationaleSummary: string;
  createdAt: string;
  recordId: string;
}): Promise<FortressRecord> {
  const { store, item, actor, formedAgainst, rationaleSummary, createdAt, recordId } = args;

  return appendFortressRecord(
    store,
    {
      id: recordId,
      tenantId: item.tenantId,
      workspaceId: item.workspaceId,
      recordType: "decisions",
      subject: {
        workId: item.workId,
        runId: item.runId,
        entityRefs: [`continuity:${item.continuityObjectId}`],
      },
      actor,
      trace: {
        contextSnapshotRefs: contextSnapshotRefs(formedAgainst),
        evidenceRefs: evidenceRefsOf(formedAgainst),
        rationaleSummary,
      },
      createdAt,
      retentionClass: "standard",
    },
    subjectKeyOf(item)
  );
}

/** Outcome of {@link auditContinuityGrounding}. */
export interface ContinuityInvalidationResult {
  readonly assessment: GroundingAssessment;
  /** The Fortress record emitted when the item was found stale; null if fresh. */
  readonly record: FortressRecord | null;
}

/**
 * Re-assess a continuity item's grounding against current business context and,
 * IF it is now stale, emit a Fortress `outcomes` record documenting the
 * invalidation. Returns the assessment either way so the caller can persist the
 * new `GroundingState` onto the item (via the continuity store).
 *
 * No record is emitted when the item is still fresh — invalidation is the
 * auditable event.
 */
export async function auditContinuityGrounding(args: {
  store: FortressStore;
  item: ContinuityItemRef;
  actor: FortressActor;
  formedAgainst: BusinessContextRef;
  current: CurrentBusinessContext;
  assessedAt: string;
  recordId: string;
}): Promise<ContinuityInvalidationResult> {
  const { store, item, actor, formedAgainst, current, assessedAt, recordId } = args;

  const assessment = assessGrounding(formedAgainst, current);
  if (!assessment.state.stale) {
    return { assessment, record: null };
  }

  const rationaleSummary =
    `Continuity item invalidated: business context moved ` +
    `(${assessment.reasons.join(", ")}). Marked ${assessment.state.freshness}; ` +
    `not merged into canonical org truth.`;

  const record = await appendFortressRecord(
    store,
    {
      id: recordId,
      tenantId: item.tenantId,
      workspaceId: item.workspaceId,
      recordType: "outcomes",
      subject: {
        workId: item.workId,
        runId: item.runId,
        entityRefs: [`continuity:${item.continuityObjectId}`],
      },
      actor,
      trace: {
        contextSnapshotRefs: contextSnapshotRefs(formedAgainst),
        evidenceRefs: evidenceRefsOf(formedAgainst),
        rationaleSummary,
      },
      createdAt: assessedAt,
      retentionClass: "standard",
    },
    subjectKeyOf(item)
  );

  return { assessment, record };
}
