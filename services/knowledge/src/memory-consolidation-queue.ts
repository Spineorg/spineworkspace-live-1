/**
 * Consolidation is a separate queue contract from document/session ingestion.
 *
 * The legacy processor does not yet enforce current source authority, durable
 * idempotency or failure propagation, and has no immediate-consolidation path.
 * Do not acknowledge its jobs or send them through the ingestion fallback.
 * Retry into the dedicated, unconsumed DLQ until authorized processing and
 * operator replay are implemented. Queue delivery is not a memory outcome.
 */
const CONSOLIDATION_QUEUES = new Set([
  "memory-consolidation-tasks",
  "memory-consolidation-tasks-test",
]);

const CONSOLIDATION_TYPES = new Set([
  "hourly",
  "daily",
  "weekly",
  "immediate_consolidation",
]);

export function isMemoryConsolidationQueue(queue: string): boolean {
  return CONSOLIDATION_QUEUES.has(queue);
}

export function isMemoryConsolidationTask(body: unknown): boolean {
  return (
    typeof body === "object" &&
    body !== null &&
    "type" in body &&
    typeof body.type === "string" &&
    CONSOLIDATION_TYPES.has(body.type)
  );
}

export function retryMemoryConsolidation(
  message: Message<unknown>,
  queue: string,
): void {
  // Payload tenant/user IDs are claims, not authority. Do not read data, call a
  // model or log memory content while the authorized processor is unavailable.
  console.error(
    JSON.stringify({
      service: "knowledge",
      code: "MEMORY_CONSOLIDATION_UNAVAILABLE",
      queue,
      message_id: message.id,
      attempts: message.attempts,
      action: "retry",
    }),
  );
  message.retry({ delaySeconds: 300 });
}

export async function handleMemoryConsolidationQueue(
  batch: MessageBatch<unknown>,
): Promise<void> {
  for (const message of batch.messages) {
    retryMemoryConsolidation(message, batch.queue);
  }
}
