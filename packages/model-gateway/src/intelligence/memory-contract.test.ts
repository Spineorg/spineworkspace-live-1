import { describe, expect, it } from "vitest";
import {
  acceptPromotion,
  evaluateMemoryAccess,
  hashMemoryBody,
  memoryClassesUsed,
  memoryRefOf,
  proposePromotion,
  toFiveScope,
  tombstoneMemory,
  validateMemoryRecord,
  type MemoryReader,
  type PromotionReceipt,
} from "./memory-contract";
import { memoryFixture } from "./memory-reference-store";

const NOW = new Date("2026-11-05T12:00:00.000Z");
const owner: MemoryReader = { tenantId: "t1", principalId: "p1", agentId: "twin-1" };
const colleague: MemoryReader = { tenantId: "t1", principalId: "p2" };

const receipt = (over: Partial<PromotionReceipt> = {}): PromotionReceipt => ({
  receiptId: "r1",
  tenantId: "t1",
  decision: "accepted",
  reviewedBy: "reviewer-1",
  reviewerKind: "human",
  reviewedAt: NOW.toISOString(),
  queueRef: "queue-1",
  ...over,
});

describe("ownership and access", () => {
  it("lets only the owner read user memory, whatever roles the reader holds", () => {
    const note = memoryFixture("user", { memoryId: "u1" });
    expect(evaluateMemoryAccess(note, owner, NOW).allow).toBe(true);
    expect(evaluateMemoryAccess(note, { ...colleague, roles: ["admin", "owner"] }, NOW)).toEqual({
      allow: false,
      reason: "not_audience",
    });
  });

  it("keeps the owner's access when the owner's roles change", () => {
    const note = memoryFixture("user", { memoryId: "u1" });
    expect(evaluateMemoryAccess(note, { ...owner, roles: ["admin"] }, NOW).allow).toBe(true);
    expect(evaluateMemoryAccess(note, { ...owner, roles: [] }, NOW).allow).toBe(true);
  });

  it("shares user memory only through explicit grants", () => {
    const shared = memoryFixture("user", { memoryId: "u1", audience: [{ kind: "principal", principalId: "p2" }] });
    expect(evaluateMemoryAccess(shared, colleague, NOW).allow).toBe(true);
    expect(evaluateMemoryAccess(shared, { ...colleague, principalId: "p3" }, NOW).allow).toBe(false);
  });

  it("is not universally readable: an organizational record with no audience reaches nobody", () => {
    const org = memoryFixture("organizational", { memoryId: "o1", audience: [] });
    expect(evaluateMemoryAccess(org, owner, NOW)).toEqual({ allow: false, reason: "not_audience" });
  });

  it("lets a role change authorization without moving or deleting the memory", () => {
    const org = memoryFixture("organizational", { memoryId: "o1", audience: [{ kind: "role", role: "finance" }] });
    expect(evaluateMemoryAccess(org, { ...colleague, roles: ["finance"] }, NOW).allow).toBe(true);
    expect(evaluateMemoryAccess(org, { ...colleague, roles: ["sales"] }, NOW).allow).toBe(false);
    expect(org.classification.lifecycle).toBe("active");
  });

  it("lets the acting agent and the principal it serves read agentic memory, and nobody else", () => {
    const run = memoryFixture("agentic", { memoryId: "a1" });
    expect(evaluateMemoryAccess(run, { tenantId: "t1", principalId: "svc", agentId: "twin-1" }, NOW).allow).toBe(true);
    expect(evaluateMemoryAccess(run, { tenantId: "t1", principalId: "p1" }, NOW).allow).toBe(true);
    expect(evaluateMemoryAccess(run, { tenantId: "t1", principalId: "p2", agentId: "twin-2" }, NOW).allow).toBe(false);
  });

  it("never crosses tenants, even for the same principal and agent", () => {
    for (const kind of ["user", "organizational", "agentic"] as const) {
      const record = memoryFixture(kind, { memoryId: `${kind}-1` });
      expect(evaluateMemoryAccess(record, { ...owner, tenantId: "t2" }, NOW)).toEqual({
        allow: false,
        reason: "cross_tenant",
      });
    }
  });

  it("withholds restricted memory unless the ceiling is raised, and ignores origin entirely", () => {
    const restricted = memoryFixture("user", {
      memoryId: "u1",
      provenance: { origin: "any-host" },
      classification: { ...memoryFixture("user", { memoryId: "x" }).classification, sensitivity: "restricted" },
    });
    expect(evaluateMemoryAccess(restricted, owner, NOW).allow).toBe(false);
    expect(evaluateMemoryAccess(restricted, owner, NOW, { ceiling: "restricted" }).allow).toBe(true);
  });

  it("does not serve candidates, expired, superseded, revoked or deleted records", () => {
    const base = memoryFixture("user", { memoryId: "u1" });
    for (const lifecycle of ["candidate", "superseded", "expired", "revoked", "deleted"] as const) {
      const record = { ...base, classification: { ...base.classification, lifecycle } };
      expect(evaluateMemoryAccess(record, owner, NOW)).toEqual({ allow: false, reason: "lifecycle" });
    }
    const lapsed = { ...base, classification: { ...base.classification, retention: { policy: "bounded" as const, expiresAt: "2026-11-05T11:00:00.000Z" } } };
    expect(evaluateMemoryAccess(lapsed, owner, NOW)).toEqual({ allow: false, reason: "expired" });
  });
});

describe("record validation", () => {
  it("accepts well-formed records of each class", () => {
    for (const kind of ["user", "organizational", "agentic"] as const) {
      expect(validateMemoryRecord(memoryFixture(kind, { memoryId: `${kind}-1` }))).toEqual([]);
    }
  });

  it("requires evidence and an explicit audience for organizational memory", () => {
    const base = memoryFixture("organizational", { memoryId: "o1" });
    const bare = { ...base, audience: [], classification: { ...base.classification, confidence: { level: "asserted" as const, evidenceRefs: [] } } };
    expect(validateMemoryRecord(bare)).toEqual(
      expect.arrayContaining(["organizational memory requires an explicit audience", "organizational memory requires evidence"]),
    );
  });

  it("refuses to share user memory with the whole tenant", () => {
    const record = memoryFixture("user", { memoryId: "u1", audience: [{ kind: "tenant" }] });
    expect(validateMemoryRecord(record)).toHaveLength(1);
  });

  it("bounds agentic memory to Work and an expiry", () => {
    const base = memoryFixture("agentic", { memoryId: "a1" });
    const unbounded = { ...base, classification: { ...base.classification, retention: { policy: "standing" as const } } };
    expect(validateMemoryRecord(unbounded)).toEqual(
      expect.arrayContaining(["agentic memory is bounded and cannot be standing", "agentic memory requires an expiry"]),
    );
  });

  it("requires derived organizational memory to carry a promotion receipt", () => {
    const derived = memoryFixture("organizational", { memoryId: "o1", derivedFrom: ["u1"] });
    expect(validateMemoryRecord(derived)).toContain("derived organizational memory must carry an accepted promotion receipt");
  });

  it("deduplicates by normalized content hash and clears it on deletion", async () => {
    expect(await hashMemoryBody("Renewal  is due\nin March")).toBe(await hashMemoryBody("Renewal is due in March"));
    const tomb = tombstoneMemory(memoryFixture("user", { memoryId: "u1" }));
    expect(tomb).toMatchObject({ body: null, contentHash: "", memoryId: "u1", lineageId: "u1" });
    expect(validateMemoryRecord(tomb)).toEqual([]);
  });
});

describe("promotion to organizational memory", () => {
  const source = memoryFixture("user", { memoryId: "u1" });
  const propose = (reader: MemoryReader = owner) =>
    proposePromotion(source, {
      memoryId: "o1",
      proposer: reader,
      audience: [{ kind: "tenant" }],
      targetType: "learning",
      now: NOW.toISOString(),
    });

  it("creates an organizational candidate with lineage that no general reader is served", () => {
    const result = propose();
    if (!result.ok) throw new Error(result.reason);
    expect(result.record).toMatchObject({ owner: { class: "organizational" }, derivedFrom: ["u1"] });
    expect(result.record.classification.lifecycle).toBe("candidate");
    expect(toFiveScope(result.record)).toBe("org_staging");
    expect(evaluateMemoryAccess(result.record, colleague, NOW)).toEqual({ allow: false, reason: "lifecycle" });
  });

  it("only lets the owner propose, and never across tenants", () => {
    expect(propose(colleague)).toEqual({ ok: false, reason: "only the owner can propose promotion" });
    expect(propose({ ...owner, tenantId: "t2" })).toEqual({ ok: false, reason: "cross-tenant promotion is not allowed" });
  });

  it("publishes only on a human, non-author, same-tenant acceptance", () => {
    const result = propose();
    if (!result.ok) throw new Error(result.reason);
    const candidate = result.record;
    expect(acceptPromotion(candidate, receipt({ reviewerKind: "automated" }))).toEqual({ ok: false, reason: "a human reviewer is required" });
    expect(acceptPromotion(candidate, receipt({ reviewedBy: "p1" }))).toEqual({ ok: false, reason: "the reviewer cannot be the author" });
    expect(acceptPromotion(candidate, receipt({ tenantId: "t2" }))).toEqual({ ok: false, reason: "receipt is for another tenant" });
    expect(acceptPromotion(candidate, receipt({ decision: "rejected" }))).toEqual({ ok: false, reason: "promotion was not accepted" });

    const accepted = acceptPromotion(candidate, receipt());
    if (!accepted.ok) throw new Error(accepted.reason);
    expect(toFiveScope(accepted.record)).toBe("org_published");
    expect(validateMemoryRecord(accepted.record)).toEqual([]);
    expect(evaluateMemoryAccess(accepted.record, colleague, NOW).allow).toBe(true);
  });
});

describe("projection onto existing owners", () => {
  it("treats conversational and episodic records as content under their owner, not a separate authority", () => {
    const base = memoryFixture("user", { memoryId: "u1" });
    const chat = { ...base, classification: { ...base.classification, contentType: "conversation" as const } };
    expect(toFiveScope(chat)).toBe("conversational");
    expect(chat.owner.class).toBe("user");
    const run = memoryFixture("agentic", { memoryId: "a1" });
    expect(toFiveScope(run)).toBe("agent");
  });

  it("reports which classes contributed to a context", () => {
    const refs = [
      { memory: memoryRefOf(memoryFixture("agentic", { memoryId: "a1" })) },
      { memory: memoryRefOf(memoryFixture("user", { memoryId: "u1" })) },
      {},
    ];
    expect(memoryClassesUsed(refs)).toEqual(["user", "agentic"]);
  });
});
