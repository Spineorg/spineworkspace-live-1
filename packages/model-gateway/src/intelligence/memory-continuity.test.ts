import { beforeEach, describe, expect, it } from "vitest";
import { acceptPromotion, evaluateMemoryAccess, proposePromotion, type MemoryReader, type MemoryRecord } from "./memory-contract";
import type { MemoryStore } from "./memory-port";
import { memoryFixture, ReferenceMemoryStore } from "./memory-reference-store";

const NOW = new Date("2026-11-05T12:00:00.000Z");

/**
 * A consumer is any host or service that reads memory and keeps a local copy. It knows nothing
 * about who wrote the record. It evicts on invalidation AND re-checks access on every cache hit,
 * which is what the port requires of every cache and index.
 */
class Consumer {
  readonly cache = new Map<string, MemoryRecord>();
  constructor(
    readonly name: string,
    private readonly store: MemoryStore,
  ) {
    store.subscribe((event) => this.cache.delete(event.memoryId));
  }

  async read(reader: MemoryReader, memoryId: string): Promise<MemoryRecord | null> {
    const hit = this.cache.get(memoryId);
    if (hit) return evaluateMemoryAccess(hit, reader, NOW).allow ? hit : null;
    const result = await this.store.get(reader, memoryId);
    if (!result.ok) return null;
    this.cache.set(memoryId, result.record);
    return result.record;
  }
}

const principal: MemoryReader = { tenantId: "t1", principalId: "p1" };
const agent: MemoryReader = { tenantId: "t1", principalId: "svc-twin", agentId: "twin-1" };
const reviewer = { receiptId: "r1", tenantId: "t1", decision: "accepted", reviewedBy: "reviewer-1", reviewerKind: "human", reviewedAt: NOW.toISOString(), queueRef: "q1" } as const;

let store: ReferenceMemoryStore;
let workbench: Consumer;
let mcpHost: Consumer;

beforeEach(() => {
  store = new ReferenceMemoryStore(() => NOW);
  workbench = new Consumer("twin-workbench", store);
  mcpHost = new Consumer("mcp-host", store);
});

describe("agentic continuity across two consumers", () => {
  it("lets a second consumer continue a run the first one started, then denies both after revocation", async () => {
    const checkpoint = memoryFixture("agentic", { memoryId: "ck-1", provenance: { origin: "twin-workbench" } });
    expect((await store.put(checkpoint)).status).toBe("created");

    expect(await workbench.read(agent, "ck-1")).not.toBeNull();
    expect(await mcpHost.read(agent, "ck-1")).not.toBeNull();

    const next = memoryFixture("agentic", {
      memoryId: "ck-2",
      lineageId: "ck-1",
      version: 2,
      supersedes: "ck-1",
      body: "plan updated by the second consumer",
      provenance: { origin: "mcp-host" },
    });
    expect((await store.put(next)).status).toBe("superseded");

    expect(await workbench.read(agent, "ck-1")).toBeNull();
    expect((await workbench.read(agent, "ck-2"))?.body).toBe("plan updated by the second consumer");
    expect((await mcpHost.read(agent, "ck-2"))?.version).toBe(2);

    const revoked = await store.revoke({ reader: principal, memoryId: "ck-2" });
    expect(revoked.ok).toBe(true);
    expect(workbench.cache.has("ck-2")).toBe(false);
    expect(mcpHost.cache.has("ck-2")).toBe(false);
    expect(await workbench.read(agent, "ck-2")).toBeNull();
    expect(await mcpHost.read(agent, "ck-2")).toBeNull();
    expect(await mcpHost.read(principal, "ck-2")).toBeNull();
  });

  it("denies a cached copy to a different reader even before any revocation", async () => {
    await store.put(memoryFixture("user", { memoryId: "u1" }));
    expect(await workbench.read(principal, "u1")).not.toBeNull();
    expect(await workbench.read({ tenantId: "t1", principalId: "p2", roles: ["admin"] }, "u1")).toBeNull();
  });

  it("does not let a stranger revoke someone else's memory", async () => {
    await store.put(memoryFixture("user", { memoryId: "u1" }));
    expect(await store.revoke({ reader: { tenantId: "t1", principalId: "p2" }, memoryId: "u1" })).toEqual({
      ok: false,
      reason: "not_authorized",
    });
    expect(await workbench.read(principal, "u1")).not.toBeNull();
  });
});

describe("tenant isolation", () => {
  it("does not transfer a tenant's memory because the user and agent are the same", async () => {
    await store.put(memoryFixture("user", { memoryId: "u1" }));
    await store.put(memoryFixture("agentic", { memoryId: "a1" }));
    const sameIdentityElsewhere: MemoryReader = { tenantId: "t2", principalId: "p1", agentId: "twin-1" };

    expect(await store.get(sameIdentityElsewhere, "u1")).toEqual({ ok: false, reason: "not_found" });
    expect(await store.get(sameIdentityElsewhere, "a1")).toEqual({ ok: false, reason: "not_found" });
    expect(await store.query(sameIdentityElsewhere, {})).toEqual([]);
    expect(await mcpHost.read(sameIdentityElsewhere, "u1")).toBeNull();
  });

  it("keeps the same memory id in two tenants separate", async () => {
    await store.put(memoryFixture("user", { memoryId: "shared-id", body: "tenant one" }));
    await store.put(memoryFixture("user", { memoryId: "shared-id", tenantId: "t2", body: "tenant two" }));
    expect((await store.get(principal, "shared-id")).ok && (await store.get(principal, "shared-id"))).toMatchObject({ record: { body: "tenant one" } });
    const t2 = await store.get({ ...principal, tenantId: "t2" }, "shared-id");
    expect(t2.ok && t2.record.body).toBe("tenant two");
  });
});

describe("promotion, source revocation and deletion", () => {
  async function promote(): Promise<void> {
    await store.put(memoryFixture("user", { memoryId: "u1", body: "customers renew faster after a kickoff call" }));
    const proposal = proposePromotion((await store.get(principal, "u1") as { ok: true; record: MemoryRecord }).record, {
      memoryId: "o1",
      proposer: principal,
      audience: [{ kind: "tenant" }],
      targetType: "learning",
      now: NOW.toISOString(),
    });
    if (!proposal.ok) throw new Error(proposal.reason);
    expect((await store.put(proposal.record)).status).toBe("created");
    const accepted = acceptPromotion(proposal.record, reviewer);
    if (!accepted.ok) throw new Error(accepted.reason);
    await store.put({ ...accepted.record, memoryId: "o1", lineageId: "o1", version: 1, supersedes: undefined });
  }

  it("serves a promoted record to two consumers only after review, never the candidate", async () => {
    await store.put(memoryFixture("user", { memoryId: "u1" }));
    const proposal = proposePromotion((await store.get(principal, "u1") as { ok: true; record: MemoryRecord }).record, {
      memoryId: "o1",
      proposer: principal,
      audience: [{ kind: "tenant" }],
      targetType: "learning",
      now: NOW.toISOString(),
    });
    if (!proposal.ok) throw new Error(proposal.reason);
    await store.put(proposal.record);

    const colleague: MemoryReader = { tenantId: "t1", principalId: "p2" };
    expect(await workbench.read(colleague, "o1")).toBeNull();
    expect(await store.query(colleague, { class: "organizational" })).toEqual([]);
  });

  it("withdraws derived organizational memory from retrieval and caches when the personal source is revoked", async () => {
    await store.put(memoryFixture("user", { memoryId: "u1" }));
    const source = (await store.get(principal, "u1")) as { ok: true; record: MemoryRecord };
    const proposal = proposePromotion(source.record, {
      memoryId: "o1",
      proposer: principal,
      audience: [{ kind: "tenant" }],
      targetType: "learning",
      now: NOW.toISOString(),
    });
    if (!proposal.ok) throw new Error(proposal.reason);
    const accepted = acceptPromotion(proposal.record, reviewer);
    if (!accepted.ok) throw new Error(accepted.reason);
    await store.put(accepted.record);

    const colleague: MemoryReader = { tenantId: "t1", principalId: "p2" };
    expect(await workbench.read(colleague, "o1")).not.toBeNull();
    expect(await mcpHost.read(colleague, "o1")).not.toBeNull();

    const result = await store.revoke({ reader: principal, memoryId: "u1" });
    expect(result.ok && result.invalidations.map((e) => e.memoryId)).toEqual(["u1", "o1"]);

    expect(workbench.cache.has("o1")).toBe(false);
    expect(mcpHost.cache.has("o1")).toBe(false);
    expect(await workbench.read(colleague, "o1")).toBeNull();
    expect(await mcpHost.read(colleague, "o1")).toBeNull();
    expect(await store.query(colleague, { class: "organizational" })).toEqual([]);
  });

  it("propagates a source system's permission change to everything derived from it", async () => {
    await store.put(memoryFixture("agentic", { memoryId: "a1", derivedFrom: ["crm-doc-9"] }));
    expect(await workbench.read(agent, "a1")).not.toBeNull();

    const events = await store.revokeSource("t1", "crm-doc-9");
    expect(events.map((e) => [e.memoryId, e.reason])).toEqual([["a1", "source_permission_changed"]]);
    expect(await workbench.read(agent, "a1")).toBeNull();
  });

  it("deletes to a tombstone: content and hash gone, identity kept, nothing served", async () => {
    await store.put(memoryFixture("user", { memoryId: "u1" }));
    expect(await mcpHost.read(principal, "u1")).not.toBeNull();

    await store.delete({ reader: principal, memoryId: "u1" });
    expect(mcpHost.cache.has("u1")).toBe(false);
    expect(await mcpHost.read(principal, "u1")).toBeNull();

    const reput = await store.put(memoryFixture("user", { memoryId: "u2" }));
    expect(reput.status).toBe("created");
  });

  it("only lets governance withdraw organizational memory", async () => {
    await promote();
    expect(await store.revoke({ reader: principal, memoryId: "o1" })).toEqual({ ok: false, reason: "not_authorized" });
    expect((await store.revoke({ reader: principal, memoryId: "o1", governanceReceiptId: "gov-1" })).ok).toBe(true);
  });
});

describe("deduplication and supersession", () => {
  it("returns the existing record for identical content from the same owner, regardless of which consumer wrote it", async () => {
    const first = await store.put(memoryFixture("user", { memoryId: "u1", provenance: { origin: "twin-workbench" } }));
    const second = await store.put(memoryFixture("user", { memoryId: "u1-dup", body: "body of u1", contentHash: "hash:body of u1", provenance: { origin: "mcp-host" } }));
    expect(first.status).toBe("created");
    expect(second).toMatchObject({ status: "duplicate", record: { memoryId: "u1" } });
  });

  it("rejects a supersession that breaks lineage", async () => {
    await store.put(memoryFixture("user", { memoryId: "u1" }));
    const result = await store.put(memoryFixture("user", { memoryId: "u2", lineageId: "other", version: 2, supersedes: "u1", body: "changed" }));
    expect(result.status).toBe("rejected");
  });
});
