import {
  evaluateMemoryAccess,
  isMemoryOwner,
  memoryDedupeKey,
  memoryOwnerKey,
  tombstoneMemory,
  validateMemoryRecord,
  type MemoryAccessOptions,
  type MemoryReader,
  type MemoryRecord,
} from "./memory-contract";
import type {
  MemoryGetResult,
  MemoryInvalidation,
  MemoryInvalidationReason,
  MemoryPutResult,
  MemoryQuery,
  MemoryStore,
  MemoryWithdrawRequest,
  MemoryWithdrawResult,
} from "./memory-port";

/**
 * Test-support reference implementation of `MemoryStore`. It exists to prove the contract's
 * behavior (continuation, revocation, supersession, deletion, tenant isolation) and to give any
 * physical store something to be compared against. It is not exported from the package and is
 * not a persistence owner.
 */
export class ReferenceMemoryStore implements MemoryStore {
  private readonly tenants = new Map<string, Map<string, MemoryRecord>>();
  private readonly listeners = new Set<(event: MemoryInvalidation) => void>();

  constructor(private readonly clock: () => Date = () => new Date()) {}

  async put(record: MemoryRecord): Promise<MemoryPutResult> {
    const issues = validateMemoryRecord(record);
    if (issues.length > 0) return { status: "rejected", issues };

    const records = this.tenantRecords(record.tenantId);
    const key = memoryDedupeKey(record);
    for (const existing of records.values()) {
      if (existing.classification.lifecycle === "active" && memoryDedupeKey(existing) === key) {
        return { status: "duplicate", record: existing };
      }
    }

    if (record.supersedes) {
      const prior = records.get(record.supersedes);
      const sameLineage =
        prior &&
        prior.lineageId === record.lineageId &&
        memoryOwnerKey(prior.owner) === memoryOwnerKey(record.owner) &&
        record.version === prior.version + 1;
      if (!prior || !sameLineage) return { status: "rejected", issues: ["supersession must continue the same lineage and owner"] };
      records.set(prior.memoryId, { ...prior, classification: { ...prior.classification, lifecycle: "superseded" } });
      records.set(record.memoryId, record);
      this.emit(prior, "superseded");
      return { status: "superseded", record };
    }

    records.set(record.memoryId, record);
    return { status: "created", record };
  }

  async get(reader: MemoryReader, memoryId: string, options?: MemoryAccessOptions): Promise<MemoryGetResult> {
    const record = this.tenants.get(reader.tenantId)?.get(memoryId);
    if (!record) return { ok: false, reason: "not_found" };
    const decision = evaluateMemoryAccess(record, reader, this.clock(), options);
    return decision.allow ? { ok: true, record } : { ok: false, reason: decision.reason };
  }

  async query(reader: MemoryReader, query: MemoryQuery, options?: MemoryAccessOptions): Promise<MemoryRecord[]> {
    const records = this.tenants.get(reader.tenantId);
    if (!records) return [];
    return [...records.values()].filter(
      (r) =>
        (!query.class || r.owner.class === query.class) &&
        (!query.contentType || r.classification.contentType === query.contentType) &&
        (!query.entityId || r.related.entityIds.includes(query.entityId)) &&
        (!query.workId || r.related.workIds.includes(query.workId)) &&
        evaluateMemoryAccess(r, reader, this.clock(), options).allow,
    );
  }

  async revoke(request: MemoryWithdrawRequest): Promise<MemoryWithdrawResult> {
    return this.withdraw(request, "revoked");
  }

  async delete(request: MemoryWithdrawRequest): Promise<MemoryWithdrawResult> {
    return this.withdraw(request, "deleted");
  }

  async revokeSource(tenantId: string, sourceId: string): Promise<MemoryInvalidation[]> {
    const out: MemoryInvalidation[] = [];
    this.cascade(tenantId, sourceId, "source_permission_changed", out);
    return out;
  }

  subscribe(listener: (event: MemoryInvalidation) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private withdraw(request: MemoryWithdrawRequest, reason: "revoked" | "deleted"): MemoryWithdrawResult {
    const records = this.tenants.get(request.reader.tenantId);
    const record = records?.get(request.memoryId);
    if (!records || !record) return { ok: false, reason: "not_found" };

    const authorized =
      record.owner.class === "organizational"
        ? Boolean(request.governanceReceiptId)
        : isMemoryOwner(record.owner, request.reader);
    if (!authorized) return { ok: false, reason: "not_authorized" };

    const invalidations: MemoryInvalidation[] = [];
    records.set(
      record.memoryId,
      reason === "deleted"
        ? tombstoneMemory(record)
        : { ...record, classification: { ...record.classification, lifecycle: "revoked" } },
    );
    invalidations.push(this.emit(record, reason));
    this.cascade(record.tenantId, record.memoryId, "source_permission_changed", invalidations);
    return { ok: true, invalidations };
  }

  private cascade(tenantId: string, sourceId: string, reason: MemoryInvalidationReason, out: MemoryInvalidation[]): void {
    const records = this.tenants.get(tenantId);
    if (!records) return;
    for (const record of [...records.values()]) {
      const live = record.classification.lifecycle === "active" || record.classification.lifecycle === "candidate";
      if (!live || !record.derivedFrom.includes(sourceId)) continue;
      records.set(record.memoryId, { ...record, classification: { ...record.classification, lifecycle: "revoked" } });
      out.push(this.emit(record, reason));
      this.cascade(tenantId, record.memoryId, reason, out);
    }
  }

  private tenantRecords(tenantId: string): Map<string, MemoryRecord> {
    let records = this.tenants.get(tenantId);
    if (!records) {
      records = new Map();
      this.tenants.set(tenantId, records);
    }
    return records;
  }

  private emit(record: MemoryRecord, reason: MemoryInvalidationReason): MemoryInvalidation {
    const event: MemoryInvalidation = {
      tenantId: record.tenantId,
      memoryId: record.memoryId,
      lineageId: record.lineageId,
      reason,
      at: this.clock().toISOString(),
    };
    for (const listener of this.listeners) listener(event);
    return event;
  }
}

/** Fixture builder for tests; the hash is a stand-in, real writers use `hashMemoryBody`. */
export function memoryFixture(
  kind: "user" | "organizational" | "agentic",
  overrides: Partial<MemoryRecord> & { memoryId: string },
): MemoryRecord {
  const body = overrides.body === undefined ? `body of ${overrides.memoryId}` : overrides.body;
  const base: MemoryRecord = {
    memoryId: overrides.memoryId,
    lineageId: overrides.lineageId ?? overrides.memoryId,
    version: 1,
    tenantId: "t1",
    owner:
      kind === "user"
        ? { class: "user", principalId: "p1" }
        : kind === "organizational"
          ? { class: "organizational" }
          : { class: "agentic", agentId: "twin-1", workId: "w1", onBehalfOf: { class: "user", principalId: "p1" } },
    classification: {
      contentType: kind === "agentic" ? "checkpoint" : kind === "organizational" ? "decision" : "note",
      sensitivity: "internal",
      lifecycle: "active",
      retention:
        kind === "agentic"
          ? { policy: "bounded", expiresAt: "2027-01-01T00:00:00.000Z" }
          : { policy: "standing" },
      freshness: { observedAt: "2026-11-05T00:00:00.000Z" },
      confidence: { level: kind === "organizational" ? "reviewed" : "asserted", evidenceRefs: kind === "organizational" ? ["evidence-1"] : [] },
    },
    audience: kind === "organizational" ? [{ kind: "tenant" }] : [],
    related: { entityIds: [], workIds: kind === "agentic" ? ["w1"] : [] },
    provenance: { origin: "any-service", capturedBy: "p1" },
    derivedFrom: [],
    body,
    contentHash: body === null ? "" : `hash:${body}`,
    createdAt: "2026-11-05T00:00:00.000Z",
  };
  return { ...base, ...overrides };
}
