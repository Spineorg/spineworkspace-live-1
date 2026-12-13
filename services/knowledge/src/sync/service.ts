import { z } from "zod";
import {
  knowledgeSourceSchema, knowledgeSourceMetadataSchema, recordKey, retrySchema, sourceKey, syncPageSchema,
  syntheticKnowledgeEventSchema, verifiedKnowledgeEventSchema,
  type KnowledgeRetry, type KnowledgeSnapshot, type KnowledgeSource,
  type KnowledgeSyncPage, type KnowledgeSourceMetadata, type VerifiedKnowledgeEvent, type VersionedKnowledgeStore,
} from "./contracts";

export class KnowledgeSyncError extends Error {
  constructor(readonly code: NonNullable<KnowledgeRetry["lastErrorCode"]>) { super(code); this.name = "KnowledgeSyncError"; }
}
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object).sort().map(key => `${JSON.stringify(key)}:${canonical(object[key])}`).join(",")}}`;
}
async function fingerprint(value: unknown): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(value)));
  return [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}
function sameSource(left: KnowledgeSource, right: KnowledgeSource): boolean { return sourceKey(left) === sourceKey(right); }
function validateSourceEvents(source: KnowledgeSource, events: VerifiedKnowledgeEvent[]): void {
  if (events.some(event => !sameSource(source, event.record))) throw new KnowledgeSyncError("scope_mismatch");
}
function highWatermark(state: KnowledgeSnapshot, source: KnowledgeSource): number {
  return state.checkpoints.find(checkpoint => sameSource(checkpoint, source))?.highWatermark ?? 0;
}
function validateSourceMetadata(state: KnowledgeSnapshot, source: KnowledgeSource, input: KnowledgeSourceMetadata, events: VerifiedKnowledgeEvent[] = []): KnowledgeSourceMetadata {
  const metadata = knowledgeSourceMetadataSchema.parse(input);
  const previous = state.checkpoints.find(checkpoint => sameSource(checkpoint, source));
  if (metadata.sourceFingerprint && !previous && state.records.some(record => sameSource(record, source))) throw new KnowledgeSyncError("source_fingerprint_mismatch");
  if (previous && previous.sourceFingerprint !== metadata.sourceFingerprint) throw new KnowledgeSyncError("source_fingerprint_mismatch");
  if (previous?.sourceHistory && metadata.sourceHistory) {
    const commonLength = Math.min(previous.sourceHistory.commits.length, metadata.sourceHistory.commits.length);
    if (previous.sourceHistory.commits.slice(0, commonLength).some((sha, index) => sha !== metadata.sourceHistory!.commits[index])) throw new KnowledgeSyncError("source_history_rewritten");
  }
  for (const event of events) {
    if (event.verification.kind === "local_repository" && (event.verification.manifestId !== metadata.sourceFingerprint || metadata.sourceHistory?.commits[event.sourcePosition - 1] !== event.verification.commitSha)) throw new KnowledgeSyncError("source_fingerprint_mismatch");
  }
  return previous?.sourceHistory && metadata.sourceHistory && previous.sourceHistory.commits.length > metadata.sourceHistory.commits.length
    ? { sourceFingerprint: metadata.sourceFingerprint, sourceHistory: previous.sourceHistory }
    : metadata;
}
function persistSourceMetadata(state: KnowledgeSnapshot, source: KnowledgeSource, metadata: KnowledgeSourceMetadata): void {
  if (!metadata.sourceFingerprint) return;
  const existing = state.checkpoints.find(checkpoint => sameSource(checkpoint, source));
  if (existing) Object.assign(existing, metadata);
  else state.checkpoints.push({ ...source, ...metadata, highWatermark: 0 });
}
export type IngestResult = { applied: number; duplicates: number; stale: number };
async function ingest(state: KnowledgeSnapshot, source: KnowledgeSource, events: VerifiedKnowledgeEvent[]): Promise<IngestResult> {
  validateSourceEvents(source, events);
  const result: IngestResult = { applied: 0, duplicates: 0, stale: 0 };
  for (const event of events) {
    const digest = await fingerprint(event);
    const receipt = state.receipts.find(item => sameSource(item, source) && item.eventId === event.eventId);
    if (receipt) {
      if (receipt.fingerprint !== digest) throw new KnowledgeSyncError("event_payload_conflict");
      result.duplicates++;
      continue;
    }
    const versions = state.records.filter(record => recordKey(record) === recordKey(event.record));
    const existing = versions.find(record => record.revision === event.record.revision);
    if (existing && canonical(existing) !== canonical(event.record)) throw new KnowledgeSyncError("record_revision_conflict");
    const latestRevision = Math.max(0, ...versions.map(record => record.revision));
    if (existing) result.duplicates++;
    else if (event.record.revision < latestRevision) { state.records.push(structuredClone(event.record)); result.stale++; }
    else { state.records.push(structuredClone(event.record)); result.applied++; }
    state.receipts.push({ ...source, eventId: event.eventId, fingerprint: digest, sourcePosition: event.sourcePosition });
  }
  return result;
}
async function applyPage(state: KnowledgeSnapshot, page: KnowledgeSyncPage): Promise<IngestResult> {
  validateSourceEvents(page.source, page.events);
  const metadata = validateSourceMetadata(state, page.source, { sourceFingerprint: page.sourceFingerprint, sourceHistory: page.sourceHistory }, page.events);
  const previous = highWatermark(state, page.source);
  if (metadata.sourceHistory && page.throughPosition > metadata.sourceHistory.commits.length) throw new KnowledgeSyncError("page_position_invalid");
  if (page.fromPosition > previous) throw new KnowledgeSyncError("checkpoint_gap");
  if (page.events.some(event => event.sourcePosition < page.fromPosition || event.sourcePosition > page.throughPosition)) throw new KnowledgeSyncError("page_position_invalid");
  const result = await ingest(state, page.source, page.events);
  const next = { ...page.source, ...metadata, highWatermark: Math.max(previous, page.throughPosition) };
  const index = state.checkpoints.findIndex(item => sameSource(item, page.source));
  if (index < 0) state.checkpoints.push(next); else state.checkpoints[index] = next;
  return result;
}

export async function ingestVerifiedSyntheticEvents(store: VersionedKnowledgeStore, inputSource: KnowledgeSource, inputEvents: unknown): Promise<IngestResult> {
  const source = knowledgeSourceSchema.parse(inputSource);
  const events = z.array(syntheticKnowledgeEventSchema).max(1000).parse(inputEvents);
  validateSourceEvents(source, events);
  return store.transaction(transaction => { validateSourceMetadata(transaction.state, source, {}, events); return ingest(transaction.state, source, events); });
}
export async function ingestVerifiedKnowledgeEvents(store: VersionedKnowledgeStore, inputSource: KnowledgeSource, inputEvents: unknown, sourceMetadata: KnowledgeSourceMetadata = {}): Promise<IngestResult> {
  const source = knowledgeSourceSchema.parse(inputSource);
  const events = z.array(verifiedKnowledgeEventSchema).max(1000).parse(inputEvents);
  validateSourceEvents(source, events);
  return store.transaction(async transaction => {
    const metadata = validateSourceMetadata(transaction.state, source, sourceMetadata, events);
    const result = await ingest(transaction.state, source, events);
    persistSourceMetadata(transaction.state, source, metadata);
    return result;
  });
}
export async function applySyncPage(store: VersionedKnowledgeStore, input: unknown): Promise<IngestResult> {
  const page = syncPageSchema.parse(input);
  return store.transaction(transaction => applyPage(transaction.state, page));
}
export async function getResumePosition(store: VersionedKnowledgeStore, inputSource: KnowledgeSource, overlap = 10): Promise<{ highWatermark: number; fromPosition: number }> {
  const source = knowledgeSourceSchema.parse(inputSource);
  const safeOverlap = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).parse(overlap);
  return store.transaction(({ state }) => {
    const mark = highWatermark(state, source);
    return { highWatermark: mark, fromPosition: Math.max(0, mark - safeOverlap) };
  });
}
export async function reconcileLateEvents(store: VersionedKnowledgeStore, inputSource: KnowledgeSource, inputEvents: unknown, sourceMetadata: KnowledgeSourceMetadata = {}): Promise<IngestResult> {
  const source = knowledgeSourceSchema.parse(inputSource);
  const events = z.array(verifiedKnowledgeEventSchema).max(1000).parse(inputEvents);
  return store.transaction(async ({ state }) => {
    const metadata = validateSourceMetadata(state, source, sourceMetadata, events);
    if (events.some(event => event.sourcePosition > highWatermark(state, source))) throw new KnowledgeSyncError("page_position_invalid");
    const result = await ingest(state, source, events);
    persistSourceMetadata(state, source, metadata);
    return result;
  });
}

export async function enqueueRetry(store: VersionedKnowledgeStore, input: { id: string; page: KnowledgeSyncPage; now: number; maxAttempts?: number; baseDelayMs?: number; maxDelayMs?: number }): Promise<KnowledgeRetry> {
  const retry = retrySchema.parse({ id: input.id, page: input.page, attempts: 0, maxAttempts: input.maxAttempts ?? 5, baseDelayMs: input.baseDelayMs ?? 1000, maxDelayMs: input.maxDelayMs ?? 60_000, nextAttemptAt: input.now, status: "pending", lastErrorCode: null });
  validateSourceEvents(retry.page.source, retry.page.events);
  return store.transaction(({ state }) => {
    const existing = state.retries.find(item => sameSource(item.page.source, retry.page.source) && item.id === retry.id);
    if (existing) {
      if (canonical(existing.page) !== canonical(retry.page)) throw new KnowledgeSyncError("event_payload_conflict");
      return structuredClone(existing);
    }
    state.retries.push(retry);
    return structuredClone(retry);
  });
}

// There is no provider fetch callback. Every due job applies a previously
// validated normalized verified page and its checkpoint in one transaction.
export async function runDueRetries(store: VersionedKnowledgeStore, input: { now: number; limit?: number }): Promise<{ completed: number; deferred: number; deadLettered: number }> {
  const now = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).parse(input.now);
  const limit = z.number().int().min(1).max(100).parse(input.limit ?? 20);
  return store.transaction(async transaction => {
    const result = { completed: 0, deferred: 0, deadLettered: 0 };
    const due = transaction.state.retries.filter(item => item.status === "pending" && item.nextAttemptAt <= now).slice(0, limit);
    for (const job of due) {
      const candidate = structuredClone(transaction.state);
      try {
        await applyPage(candidate, job.page);
        candidate.retries = candidate.retries.filter(item => !(item.id === job.id && sameSource(item.page.source, job.page.source)));
        transaction.state = candidate;
        result.completed++;
      } catch (error) {
        const current = transaction.state.retries.find(item => item.id === job.id && sameSource(item.page.source, job.page.source))!;
        current.attempts++;
        current.lastErrorCode = error instanceof KnowledgeSyncError ? error.code : "sync_failed";
        if (current.attempts >= current.maxAttempts) { current.status = "dead_letter"; result.deadLettered++; }
        else {
          const delay = Math.min(current.maxDelayMs, current.baseDelayMs * 2 ** (current.attempts - 1));
          current.nextAttemptAt = Math.min(Number.MAX_SAFE_INTEGER, now + delay);
          result.deferred++;
        }
      }
    }
    return result;
  });
}
