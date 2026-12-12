/**
 * Fortress append-writer + tamper-evidence helper (G-15).
 *
 * A PURE, dependency-injected module: it never talks to a live database.
 * Callers inject a `FortressStore` (backed by Neon/D1/an in-memory fake) and
 * the writer computes the tamper-evidence hash chain deterministically.
 *
 * Tamper-evidence model
 * ----------------------
 * For each subject stream, records form a hash chain:
 *
 *   recordHash = sha256( canonical(record-without-hashes) + prevHash )
 *
 * where `prevHash` is the previous record's `recordHash` (or "" for the first).
 * Because `recordHash` is derived from the full canonical content chained onto
 * the prior hash, mutating any earlier record's content invalidates that
 * record's hash AND every hash after it — so tampering is detectable by
 * re-verifying the chain.
 *
 * FROZEN INVARIANT: there is NO code path here that stores raw model
 * chain-of-thought. The writer only ever persists the `FortressRecord`
 * (whose `rationaleSummary` is a summary), and for rationale-required record
 * types it REFUSES to append a record with a missing/blank summary.
 */

import { canonicalize, sha256Hex } from "./fortress-hash.js";
import {
  FORTRESS_RATIONALE_REQUIRED,
  type FortressRecord,
  type FortressRecordType,
} from "./fortress.js";

/**
 * Key that identifies one append stream (one hash chain). Records within the
 * same tenant + subject are chained together.
 */
export interface FortressSubjectKey {
  readonly tenantId: string;
  readonly recordType?: FortressRecordType;
  readonly workId?: string;
  readonly runId?: string;
}

/**
 * The injected persistence boundary. Implementations may be backed by Neon
 * Postgres, D1, or an in-memory fake (used in tests). The writer only depends
 * on this interface — never on a concrete store.
 */
export interface FortressStore {
  /** Append a fully-hashed record. MUST NOT mutate existing records. */
  append(record: FortressRecord): Promise<void>;
  /** Return the head (latest) record hash for a subject stream, or null. */
  head(subjectKey: FortressSubjectKey): Promise<{ recordHash: string } | null>;
  /** List records for a subject stream in append order. */
  list(subjectKey: FortressSubjectKey): Promise<FortressRecord[]>;
}

/** Input to `appendFortressRecord`: a record without the tamper-evidence fields. */
export type FortressAppendInput = Omit<FortressRecord, "recordHash" | "prevHash">;

export class FortressRationaleRequiredError extends Error {
  constructor(recordType: FortressRecordType) {
    super(
      `Fortress record_type "${recordType}" requires a non-empty rationaleSummary; refusing to append.`
    );
    this.name = "FortressRationaleRequiredError";
  }
}

/**
 * The canonical content that is hashed for a record — everything EXCEPT the
 * tamper-evidence fields themselves (which are derived from this content).
 */
function hashableContent(record: FortressAppendInput): unknown {
  return {
    id: record.id,
    tenantId: record.tenantId,
    workspaceId: record.workspaceId,
    recordType: record.recordType,
    subject: record.subject,
    actor: record.actor,
    trace: record.trace,
    createdAt: record.createdAt,
    retentionClass: record.retentionClass,
  };
}

/**
 * Compute the tamper-evidence hash for a record chained onto `prevHash`.
 * Deterministic and runtime-stable (canonical JSON + SHA-256).
 */
export async function computeRecordHash(
  record: FortressAppendInput,
  prevHash: string | null
): Promise<string> {
  const payload = canonicalize(hashableContent(record)) + "|" + (prevHash ?? "");
  return sha256Hex(payload);
}

function requiresRationale(recordType: FortressRecordType): boolean {
  return FORTRESS_RATIONALE_REQUIRED.has(recordType);
}

function hasRationaleSummary(record: FortressAppendInput): boolean {
  const summary = record.trace?.rationaleSummary;
  return typeof summary === "string" && summary.trim().length > 0;
}

/**
 * Append a record to the Fortress plane through the injected store.
 *
 * - Refuses (throws `FortressRationaleRequiredError`) when the record type
 *   requires a rationale summary and none is present.
 * - Chains the record onto the current head hash for its subject stream.
 * - Returns the persisted record with `recordHash` + `prevHash` populated.
 */
export async function appendFortressRecord(
  store: FortressStore,
  record: FortressAppendInput,
  subjectKey: FortressSubjectKey
): Promise<FortressRecord> {
  if (requiresRationale(record.recordType) && !hasRationaleSummary(record)) {
    throw new FortressRationaleRequiredError(record.recordType);
  }

  const head = await store.head(subjectKey);
  const prevHash: string | null = head ? head.recordHash : null;
  const recordHash = await computeRecordHash(record, prevHash);

  const sealed: FortressRecord = {
    ...record,
    prevHash,
    recordHash,
  };

  await store.append(sealed);
  return sealed;
}

/** Result of verifying a subject stream's hash chain. */
export interface FortressChainVerification {
  readonly valid: boolean;
  /** Index of the first record whose hash/link does not verify, if any. */
  readonly brokenAtIndex?: number;
  readonly reason?: string;
}

/**
 * Re-verify a subject stream's hash chain. Recomputes each record's hash from
 * its content + the prior record's hash and checks the links. Any tampering
 * with an earlier record's content (or a broken link) is detected here.
 */
export async function verifyFortressChain(
  records: readonly FortressRecord[]
): Promise<FortressChainVerification> {
  let expectedPrev: string | null = null;

  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];

    if ((record.prevHash ?? null) !== expectedPrev) {
      return {
        valid: false,
        brokenAtIndex: i,
        reason: `prevHash link mismatch at index ${i}`,
      };
    }

    const recomputed = await computeRecordHash(record, record.prevHash ?? null);
    if (recomputed !== record.recordHash) {
      return {
        valid: false,
        brokenAtIndex: i,
        reason: `recordHash mismatch at index ${i} (content tampered)`,
      };
    }

    expectedPrev = record.recordHash ?? null;
  }

  return { valid: true };
}
