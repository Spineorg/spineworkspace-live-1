import { describe, expect, it } from "vitest";
import { INTERNAL_PLATFORM_TENANT_ID } from "@spineworkspace/types";
import {
  resolveContextEvidence,
  ResolutionContextError,
  type ContextEvidenceCandidate,
} from "./resolver";
import type { MemoryLevel, MemoryRecord } from "./types";

const T = INTERNAL_PLATFORM_TENANT_ID;
const CTX = { tenantId: T, actorId: "devin-agent", purpose: "session test" };

let n = 0;
function rec(over: Partial<MemoryRecord> & { level: MemoryLevel }): MemoryRecord {
  n += 1;
  return {
    id: `m${n}`,
    tenantId: T,
    kind: "episodic",
    content: over.content ?? `record ${n}`,
    entityRefs: [],
    kpiRefs: [],
    evidenceRefs: over.evidenceRefs ?? [`ref-${n}`],
    confidence: over.confidence,
    source: over.source ?? "test",
    generatedBy: "test",
    status: over.status ?? "active",
    createdAt: over.createdAt ?? "2026-09-01T00:00:00Z",
    temporal: over.temporal,
    ...over,
  };
}

const cand = (memory: MemoryRecord, relevance: number): ContextEvidenceCandidate => ({
  memory,
  relevance,
});

describe("resolveContextEvidence — authorization gate", () => {
  it("requires tenantId, actorId, purpose", () => {
    expect(() => resolveContextEvidence([], { tenantId: "", actorId: "a", purpose: "p" })).toThrow(
      ResolutionContextError
    );
    expect(() => resolveContextEvidence([], { tenantId: T, actorId: "", purpose: "p" })).toThrow(
      ResolutionContextError
    );
    expect(() => resolveContextEvidence([], { tenantId: T, actorId: "a", purpose: "" })).toThrow(
      ResolutionContextError
    );
  });
});

describe("resolveContextEvidence — isolation & supersession", () => {
  it("drops candidates from other tenants", () => {
    const out = resolveContextEvidence(
      [
        cand(rec({ level: "L1", tenantId: "iw-customer-zero" }), 0.99),
        cand(rec({ level: "L3" }), 0.1),
      ],
      CTX
    );
    expect(out.ranked.map((c) => c.memory.tenantId)).toEqual([T]);
    expect(out.rejected[0].reason).toBe("tenant_mismatch");
  });

  it("superseded/rejected/expired evidence loses outright", () => {
    const out = resolveContextEvidence(
      [cand(rec({ level: "L7", status: "superseded" }), 0.99), cand(rec({ level: "L1" }), 0.1)],
      CTX
    );
    expect(out.ranked).toHaveLength(1);
    expect(out.ranked[0].memory.level).toBe("L1");
    expect(out.rejected[0].reason).toBe("status_superseded");
  });
});

describe("resolveContextEvidence — authority beats relevance", () => {
  it("L6 governed beats a higher-scoring vault L1 hit", () => {
    const out = resolveContextEvidence(
      [cand(rec({ level: "L1", source: "session-vault" }), 0.99), cand(rec({ level: "L6" }), 0.2)],
      CTX
    );
    expect(out.ranked.map((c) => c.memory.level)).toEqual(["L6", "L1"]);
  });

  it("stale high-similarity history cannot override current canonical", () => {
    const out = resolveContextEvidence(
      [
        cand(rec({ level: "L1", createdAt: "2025-01-01T00:00:00Z" }), 0.98),
        cand(rec({ level: "L7", createdAt: "2026-09-17T00:00:00Z" }), 0.1),
      ],
      CTX
    );
    expect(out.ranked[0].memory.level).toBe("L7");
    // and the synthesized evidence carries system_of_record authority
    expect(out.evidence[0].authority).toBe("system_of_record");
    expect(out.evidence[1].authority).toBe("user_supplied");
  });

  it("within a level: confidence → freshness → relevance", () => {
    const old = rec({ level: "L3", confidence: 0.5, createdAt: "2026-01-01T00:00:00Z" });
    const fresh = rec({ level: "L3", confidence: 0.5, createdAt: "2026-09-15T00:00:00Z" });
    const confident = rec({ level: "L3", confidence: 0.9, createdAt: "2026-01-01T00:00:00Z" });
    const out = resolveContextEvidence(
      [cand(fresh, 0.9), cand(old, 0.95), cand(confident, 0.1)],
      CTX
    );
    // confident (0.9) first; then freshness breaks the 0.5 tie (fresh > old)
    // even though old had higher relevance
    expect(out.ranked.map((c) => c.memory.id)).toEqual([confident.id, fresh.id, old.id]);
  });
});

describe("resolveContextEvidence — bundle feed", () => {
  it("evidenceIds reference only admitted evidence; memory items mirror ranked", () => {
    const out = resolveContextEvidence(
      [
        cand(rec({ level: "L5", evidenceRefs: ["zendesk_1", "slack_9"] }), 0.5),
        cand(rec({ level: "L1", status: "expired" }), 0.99),
      ],
      CTX
    );
    expect(out.evidenceIds).toHaveLength(2);
    expect(out.evidenceIds).toEqual(out.evidence.map((e) => e.evidenceId));
    expect(out.memory).toHaveLength(1);
    expect(out.memory[0].memoryId).toBe(out.ranked[0].memory.id);
  });

  it("dedupes by record id and enforces budget", () => {
    const shared = rec({ level: "L2" });
    const out = resolveContextEvidence(
      [cand(shared, 0.9), cand(shared, 0.8), cand(rec({ level: "L2" }), 0.7)],
      CTX,
      { limit: 1 }
    );
    expect(out.ranked).toHaveLength(1);
    expect(out.rejected.map((r) => r.reason).sort()).toEqual(["duplicate", "over_budget"]);
  });
});
