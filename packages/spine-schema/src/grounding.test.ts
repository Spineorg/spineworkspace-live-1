import { describe, expect, it } from "vitest";
import {
  assessGrounding,
  isGroundingStale,
  type BusinessContextRef,
  type CurrentBusinessContext,
} from "./grounding.js";
import {
  auditContinuityGrounding,
  emitContinuityFormationTrace,
  type ContinuityItemRef,
} from "./continuity-grounding-fortress.js";
import type { FortressActor, FortressRecord } from "./fortress.js";
import {
  verifyFortressChain,
  type FortressStore,
  type FortressSubjectKey,
} from "./fortress-writer.js";

// ─── In-memory fake FortressStore (append-oriented) ─────────────────────────

class InMemoryFortressStore implements FortressStore {
  private readonly byStream = new Map<string, FortressRecord[]>();

  private keyOf(k: FortressSubjectKey): string {
    return [k.tenantId, k.workId ?? "", k.runId ?? ""].join("::");
  }

  async append(record: FortressRecord): Promise<void> {
    const key = this.keyOf({
      tenantId: record.tenantId,
      workId: record.subject.workId,
      runId: record.subject.runId,
    });
    const list = this.byStream.get(key) ?? [];
    list.push(record);
    this.byStream.set(key, list);
  }

  async head(subjectKey: FortressSubjectKey): Promise<{ recordHash: string } | null> {
    const list = this.byStream.get(this.keyOf(subjectKey)) ?? [];
    const last = list[list.length - 1];
    return last?.recordHash ? { recordHash: last.recordHash } : null;
  }

  async list(subjectKey: FortressSubjectKey): Promise<FortressRecord[]> {
    return [...(this.byStream.get(this.keyOf(subjectKey)) ?? [])];
  }
}

const REF: BusinessContextRef = {
  objectiveId: "obj_growth",
  goalId: "goal_expand_emea",
  kpiRefs: ["kpi_arr", "kpi_logo_retention"],
  contextSnapshotId: "ctx_snap_100",
  contextVersion: 5,
  formedAgainstAt: "2026-09-08T10:00:00Z",
};

const ITEM: ContinuityItemRef = {
  continuityObjectId: "obj:organizational-synthesis:abc-123",
  tenantId: "tenant_acme",
  workspaceId: "ws_default",
  workId: "work_emea_99",
  runId: "run_001",
};

const ACTOR: FortressActor = { actorType: "twin", actorId: "twin_csm" };

describe("assessGrounding — pure staleness/invalidation", () => {
  it("keeps an item fresh when the referenced context is unchanged", () => {
    const current: CurrentBusinessContext = {
      objectiveId: "obj_growth",
      goalId: "goal_expand_emea",
      kpiRefs: ["kpi_logo_retention", "kpi_arr"], // order does not matter
      contextSnapshotId: "ctx_snap_100",
      contextVersion: 5,
      chainComplete: true,
      freshness: "live",
    };
    const { state, reasons } = assessGrounding(REF, current);
    expect(state.stale).toBe(false);
    expect(reasons).toEqual([]);
    expect(state.freshness).toBe("live");
    expect(state.chainComplete).toBe(true);
    expect(state.uncertainty).toBeUndefined();
  });

  it("marks stale when the objective moves", () => {
    const current: CurrentBusinessContext = {
      objectiveId: "obj_retention", // moved
      goalId: "goal_expand_emea",
      contextVersion: 5,
      chainComplete: true,
    };
    const { state, reasons } = assessGrounding(REF, current);
    expect(state.stale).toBe(true);
    expect(reasons).toContain("objective_changed");
    expect(state.freshness).toBe("historical");
    expect(state.uncertainty?.[0]).toMatch(/business context moved/i);
  });

  it("marks stale when the KPI set changes", () => {
    const current: CurrentBusinessContext = {
      objectiveId: "obj_growth",
      goalId: "goal_expand_emea",
      kpiRefs: ["kpi_arr"], // dropped one
      chainComplete: true,
    };
    expect(isGroundingStale(REF, current)).toBe(true);
    expect(assessGrounding(REF, current).reasons).toContain("kpi_set_changed");
  });

  it("marks stale when the context version advances", () => {
    const current: CurrentBusinessContext = { contextVersion: 6, chainComplete: true };
    const { reasons } = assessGrounding(REF, current);
    expect(reasons).toEqual(["context_version_advanced"]);
  });

  it("marks stale when the snapshot changes", () => {
    const current: CurrentBusinessContext = {
      contextSnapshotId: "ctx_snap_101",
      chainComplete: true,
    };
    expect(assessGrounding(REF, current).reasons).toContain("snapshot_changed");
  });

  it("preserves chainComplete honesty (false → uncertainty marker, not silence)", () => {
    const current: CurrentBusinessContext = {
      objectiveId: "obj_growth",
      goalId: "goal_expand_emea",
      contextSnapshotId: "ctx_snap_100",
      contextVersion: 5,
      chainComplete: false, // chain not fully populated
    };
    const { state } = assessGrounding(REF, current);
    expect(state.stale).toBe(false);
    expect(state.chainComplete).toBe(false);
    expect(state.uncertainty?.some((u) => /chainComplete=false/.test(u))).toBe(true);
  });

  it("does not spuriously invalidate on fields the ref does not assert", () => {
    const partialRef: BusinessContextRef = { formedAgainstAt: "2026-09-08T10:00:00Z" };
    const current: CurrentBusinessContext = {
      objectiveId: "obj_anything",
      contextVersion: 99,
      chainComplete: true,
    };
    expect(isGroundingStale(partialRef, current)).toBe(false);
  });

  it("defaults freshness to unknown (never silently live) when not asserted", () => {
    const current: CurrentBusinessContext = { chainComplete: true };
    expect(assessGrounding(REF, current).state.freshness).toBe("unknown");
  });
});

describe("continuity ↔ Fortress bridge", () => {
  it("emits a Fortress decision-trace on formation (summary only, chained)", async () => {
    const store = new InMemoryFortressStore();
    const record = await emitContinuityFormationTrace({
      store,
      item: ITEM,
      actor: ACTOR,
      formedAgainst: REF,
      rationaleSummary: "Formed EMEA-expansion synthesis from Q3 pipeline signals (summary).",
      createdAt: "2026-09-08T10:00:00Z",
      recordId: "fr_form_001",
    });

    expect(record.recordType).toBe("decisions");
    expect(record.trace.rationaleSummary).toMatch(/summary/i);
    expect(record.subject.entityRefs).toContain(`continuity:${ITEM.continuityObjectId}`);
    expect(record.trace.contextSnapshotRefs).toEqual(["ctx_snap_100"]);
    expect(record.trace.evidenceRefs).toContain("objective:obj_growth");
    expect(record.prevHash).toBeNull();
    expect(record.recordHash).toBeTruthy();

    // No raw-chain-of-thought field ever appears on the emitted trace.
    expect(Object.keys(record.trace)).not.toContain("chainOfThought");
  });

  it("emits an invalidation trace only when the item goes stale, chained after formation", async () => {
    const store = new InMemoryFortressStore();
    await emitContinuityFormationTrace({
      store,
      item: ITEM,
      actor: ACTOR,
      formedAgainst: REF,
      rationaleSummary: "Formed EMEA-expansion synthesis (summary).",
      createdAt: "2026-09-08T10:00:00Z",
      recordId: "fr_form_001",
    });

    // Still fresh → no invalidation record emitted.
    const fresh = await auditContinuityGrounding({
      store,
      item: ITEM,
      actor: ACTOR,
      formedAgainst: REF,
      current: {
        objectiveId: "obj_growth",
        goalId: "goal_expand_emea",
        kpiRefs: ["kpi_arr", "kpi_logo_retention"],
        contextSnapshotId: "ctx_snap_100",
        contextVersion: 5,
        chainComplete: true,
      },
      assessedAt: "2026-09-08T11:00:00Z",
      recordId: "fr_inval_skip",
    });
    expect(fresh.record).toBeNull();
    expect(fresh.assessment.state.stale).toBe(false);

    // Context moves → invalidation record emitted.
    const stale = await auditContinuityGrounding({
      store,
      item: ITEM,
      actor: ACTOR,
      formedAgainst: REF,
      current: { objectiveId: "obj_pivot", contextVersion: 7, chainComplete: true },
      assessedAt: "2026-09-08T12:00:00Z",
      recordId: "fr_inval_001",
    });
    expect(stale.record).not.toBeNull();
    expect(stale.record?.recordType).toBe("outcomes");
    expect(stale.assessment.state.stale).toBe(true);
    expect(stale.record?.trace.rationaleSummary).toMatch(/invalidated/i);

    // The whole subject stream (formation + invalidation) is a valid hash chain.
    const records = await store.list({
      tenantId: ITEM.tenantId,
      workId: ITEM.workId,
      runId: ITEM.runId,
    });
    expect(records).toHaveLength(2);
    expect(records[1].prevHash).toBe(records[0].recordHash);
    expect((await verifyFortressChain(records)).valid).toBe(true);
  });
});
