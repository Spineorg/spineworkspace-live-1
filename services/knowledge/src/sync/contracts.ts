import { z } from "zod";

const identifier = z.string().min(1).max(200).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/);
const position = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const safeUrl = z.string().max(2048).url().refine(value => {
  const parsed = new URL(value);
  return ["http:", "https:"].includes(parsed.protocol) && !parsed.username && !parsed.password && !parsed.search;
}, "source links must use HTTP(S) without credentials or query strings");

export const knowledgeScopeSchema = z.strictObject({ tenantId: identifier, workspaceId: identifier, actorId: identifier });
export type KnowledgeScope = z.infer<typeof knowledgeScopeSchema>;
export const knowledgeSourceSchema = z.strictObject({ tenantId: identifier, workspaceId: identifier, sourceId: identifier });
export type KnowledgeSource = z.infer<typeof knowledgeSourceSchema>;

export const knowledgeRecordSchema = z.strictObject({
  schemaVersion: z.literal(1),
  tenantId: identifier,
  workspaceId: identifier,
  sourceId: identifier,
  id: identifier,
  revision: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  category: z.enum(["knowledge", "decision", "memory", "session"]),
  approval: z.enum(["approved", "pending", "revoked", "tombstone"]),
  title: z.string().min(1).max(300),
  text: z.string().max(100_000),
  access: z.strictObject({
    scope: z.enum(["organization", "personal"]),
    ownerActorId: identifier,
    allowedActorIds: z.array(identifier).max(1000).refine(ids => new Set(ids).size === ids.length, "duplicate actor IDs"),
  }),
  provenance: z.strictObject({ sourceUrl: safeUrl, sourceRevision: z.string().min(1).max(200), link: safeUrl }),
  updatedAt: z.iso.datetime(),
}).refine(record => record.approval !== "tombstone" || record.text === "", "tombstones must not carry text");
export type KnowledgeRecord = z.infer<typeof knowledgeRecordSchema>;

// This envelope represents verified, normalized SYNTHETIC fixtures only. It is
// not a signature verifier or authority to accept a live provider's raw payload.
export const syntheticKnowledgeEventSchema = z.strictObject({
  schemaVersion: z.literal(1),
  eventId: identifier,
  sourcePosition: position,
  verification: z.strictObject({ kind: z.literal("synthetic_fixture"), verified: z.literal(true), fixtureId: identifier }),
  record: knowledgeRecordSchema,
});
export type SyntheticKnowledgeEvent = z.infer<typeof syntheticKnowledgeEventSchema>;

export const syncPageSchema = z.strictObject({
  source: knowledgeSourceSchema,
  fromPosition: position,
  throughPosition: position,
  complete: z.literal(true),
  events: z.array(syntheticKnowledgeEventSchema).max(1000),
}).refine(page => page.fromPosition <= page.throughPosition, "page bounds are reversed");
export type KnowledgeSyncPage = z.infer<typeof syncPageSchema>;

const checkpointSchema = knowledgeSourceSchema.extend({ highWatermark: position });
const receiptSchema = knowledgeSourceSchema.extend({ eventId: identifier, fingerprint: z.string().regex(/^[a-f0-9]{64}$/), sourcePosition: position });
export const retrySchema = z.strictObject({
  id: identifier,
  page: syncPageSchema,
  attempts: z.number().int().min(0).max(20),
  maxAttempts: z.number().int().min(1).max(20),
  baseDelayMs: z.number().int().min(1).max(86_400_000),
  maxDelayMs: z.number().int().min(1).max(86_400_000),
  nextAttemptAt: position,
  status: z.enum(["pending", "dead_letter"]),
  lastErrorCode: z.enum(["event_payload_conflict", "record_revision_conflict", "scope_mismatch", "checkpoint_gap", "page_position_invalid", "sync_failed"]).nullable(),
});
export type KnowledgeRetry = z.infer<typeof retrySchema>;
export const knowledgeSnapshotSchema = z.strictObject({
  schemaVersion: z.literal(1),
  records: z.array(knowledgeRecordSchema),
  receipts: z.array(receiptSchema),
  checkpoints: z.array(checkpointSchema),
  retries: z.array(retrySchema),
}).superRefine((state, context) => {
  const unique = (keys: string[], path: string) => {
    if (new Set(keys).size !== keys.length) context.addIssue({ code: "custom", path: [path], message: "duplicate_knowledge_snapshot_key" });
  };
  unique(state.records.map(record => JSON.stringify([recordKey(record), record.revision])), "records");
  unique(state.receipts.map(receipt => JSON.stringify([sourceKey(receipt), receipt.eventId])), "receipts");
  unique(state.checkpoints.map(sourceKey), "checkpoints");
  unique(state.retries.map(retry => JSON.stringify([sourceKey(retry.page.source), retry.id])), "retries");
});
export type KnowledgeSnapshot = z.infer<typeof knowledgeSnapshotSchema>;
export const emptyKnowledgeSnapshot = (): KnowledgeSnapshot => ({ schemaVersion: 1, records: [], receipts: [], checkpoints: [], retries: [] });

export interface KnowledgeTransaction { state: KnowledgeSnapshot }
export interface VersionedKnowledgeStore {
  // Must isolate callbacks and commit the entire validated state atomically.
  // Throwing (including a failed durable commit) must leave the old state intact.
  transaction<T>(work: (transaction: KnowledgeTransaction) => Promise<T> | T): Promise<T>;
  // Returns latest states, including refusals/tombstones; callers must apply
  // approval and current actor access AFTER choosing the latest revision.
  listLatest(scope: KnowledgeScope): Promise<KnowledgeRecord[]>;
}

export function sourceKey(source: KnowledgeSource): string {
  return JSON.stringify([source.tenantId, source.workspaceId, source.sourceId]);
}
export function recordKey(record: KnowledgeRecord): string {
  return JSON.stringify([record.tenantId, record.workspaceId, record.sourceId, record.id]);
}
export function latestRecords(snapshot: KnowledgeSnapshot, input: KnowledgeScope): KnowledgeRecord[] {
  const scope = knowledgeScopeSchema.parse(input);
  snapshot = knowledgeSnapshotSchema.parse(snapshot);
  const latest = new Map<string, KnowledgeRecord>();
  for (const record of snapshot.records) {
    if (record.tenantId !== scope.tenantId || record.workspaceId !== scope.workspaceId) continue;
    const key = recordKey(record);
    if (!latest.has(key) || latest.get(key)!.revision < record.revision) latest.set(key, record);
  }
  return structuredClone([...latest.values()]);
}

export function parseKnowledgeSnapshot(input: unknown): KnowledgeSnapshot {
  return knowledgeSnapshotSchema.parse(input);
}
