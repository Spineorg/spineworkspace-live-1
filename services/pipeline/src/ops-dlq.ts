/**
 * Dead-letter intake for the pipeline.
 *
 * `ops-dlq` had three producers and no consumer, so a message that failed three times was accepted by the queue and
 * then vanished: no error surfaced to the caller, no retry happened, and nothing could be replayed. This module is the
 * consumer that makes failure observable.
 *
 * Rules it enforces:
 *   - every failed message becomes a durable row before it is acked, so an ack means "recorded", not "received";
 *   - the row is keyed by (queue, message id) and inserted with INSERT OR IGNORE, so a redelivery cannot duplicate it;
 *   - the payload is stored as a SHA-256 digest plus the error, not the body: a dead letter can carry customer data,
 *     and the replay path re-reads the original from the source queue rather than trusting a copy here;
 *   - a message that cannot be recorded is retried, never acked.
 *
 * This consumer never re-publishes to `ops-dlq` and declares no dead-letter queue of its own, because a dead-letter
 * queue that dead-letters into itself is an infinite loop.
 */

export interface DeadLetterEnvelope {
  queue: string;
  messageId: string;
  attempts: number;
  payloadSha256: string;
  error: string;
  correlationId: string | null;
  receivedAt: string;
}

export interface DeadLetterStore {
  insert(envelope: DeadLetterEnvelope): Promise<"inserted" | "duplicate">;
}

export interface DeadLetterBatchMessage {
  id: string;
  attempts?: number;
  body: unknown;
  ack(): void;
  retry(): void;
}

/** D1-backed store. INSERT OR IGNORE keeps redelivery idempotent. */
export function d1DeadLetterStore(db: { prepare(sql: string): { bind(...values: unknown[]): { run(): Promise<{ meta?: { changes?: number } }> } } }): DeadLetterStore {
  return {
    async insert(envelope) {
      const result = await db
        .prepare(
          `INSERT OR IGNORE INTO ops_dead_letters
             (queue, message_id, attempts, payload_sha256, error, correlation_id, received_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .bind(
          envelope.queue,
          envelope.messageId,
          envelope.attempts,
          envelope.payloadSha256,
          envelope.error,
          envelope.correlationId,
          envelope.receivedAt,
        )
        .run();
      const changes = result?.meta?.changes ?? 0;
      return changes > 0 ? "inserted" : "duplicate";
    },
  };
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function errorMessage(body: unknown): string {
  const record = body as { error?: unknown; failure?: unknown } | null;
  const value = record?.error ?? record?.failure;
  return typeof value === "string" ? value.slice(0, 500) : "unknown failure";
}

function correlationId(body: unknown): string | null {
  const record = body as { correlationId?: unknown; correlation_id?: unknown; requestId?: unknown } | null;
  const value = record?.correlationId ?? record?.correlation_id ?? record?.requestId;
  return typeof value === "string" ? value : null;
}

export interface DeadLetterResult {
  recorded: number;
  duplicates: number;
  retried: number;
}

/**
 * Record every failed message. A message is acked only after its row exists; anything else is retried so the failure
 * survives the invocation.
 */
export async function handleDeadLetterBatch(
  queue: string,
  messages: readonly DeadLetterBatchMessage[],
  store: DeadLetterStore,
  now: () => Date = () => new Date(),
): Promise<DeadLetterResult> {
  const result: DeadLetterResult = { recorded: 0, duplicates: 0, retried: 0 };
  for (const message of messages) {
    try {
      const serialized = typeof message.body === "string" ? message.body : JSON.stringify(message.body ?? null);
      const outcome = await store.insert({
        queue,
        messageId: message.id,
        attempts: message.attempts ?? 1,
        payloadSha256: await sha256(serialized),
        error: errorMessage(message.body),
        correlationId: correlationId(message.body),
        receivedAt: now().toISOString(),
      });
      if (outcome === "inserted") result.recorded += 1;
      else result.duplicates += 1;
      message.ack();
    } catch {
      result.retried += 1;
      message.retry();
    }
  }
  return result;
}
