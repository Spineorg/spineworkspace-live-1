import type {
  MemoryAccessOptions,
  MemoryClass,
  MemoryContentType,
  MemoryDenial,
  MemoryReader,
  MemoryRecord,
} from "./memory-contract";

/**
 * The port any physical memory store or index must satisfy. Several stores may sit behind it;
 * none is implied. Callers never learn which one answered.
 */

export type MemoryInvalidationReason =
  | "revoked"
  | "deleted"
  | "superseded"
  | "source_permission_changed"
  | "audience_changed";

/** Emitted for every change that makes a previously served record unservable. Caches and indexes must evict on it. */
export interface MemoryInvalidation {
  tenantId: string;
  memoryId: string;
  lineageId: string;
  reason: MemoryInvalidationReason;
  at: string;
}

export type MemoryPutResult =
  | { status: "created" | "duplicate" | "superseded"; record: MemoryRecord }
  | { status: "rejected"; issues: string[] };

/** "not_found" and every denial must be presented to a caller as the same absence. */
export type MemoryGetResult = { ok: true; record: MemoryRecord } | { ok: false; reason: MemoryDenial | "not_found" };

export interface MemoryQuery {
  class?: MemoryClass;
  contentType?: MemoryContentType;
  entityId?: string;
  workId?: string;
}

export interface MemoryWithdrawRequest {
  reader: MemoryReader;
  memoryId: string;
  /** Required to withdraw organizational memory: that decision belongs to governance, not the caller. */
  governanceReceiptId?: string;
}

export type MemoryWithdrawResult =
  | { ok: true; invalidations: MemoryInvalidation[] }
  | { ok: false; reason: "not_found" | "not_authorized" };

export interface MemoryStore {
  /** Deduplicates, applies supersession, rejects records that break the contract. */
  put(record: MemoryRecord): Promise<MemoryPutResult>;
  get(reader: MemoryReader, memoryId: string, options?: MemoryAccessOptions): Promise<MemoryGetResult>;
  query(reader: MemoryReader, query: MemoryQuery, options?: MemoryAccessOptions): Promise<MemoryRecord[]>;
  /** Withdraws the record and everything derived from it. */
  revoke(request: MemoryWithdrawRequest): Promise<MemoryWithdrawResult>;
  /** Deletes to a tombstone and withdraws everything derived from it. */
  delete(request: MemoryWithdrawRequest): Promise<MemoryWithdrawResult>;
  /** A source system changed its permissions: withdraw everything derived from that source. */
  revokeSource(tenantId: string, sourceId: string): Promise<MemoryInvalidation[]>;
  subscribe(listener: (event: MemoryInvalidation) => void): () => void;
}
