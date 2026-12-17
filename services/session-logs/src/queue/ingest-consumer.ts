/**
 * Ingest Queue Consumer
 *
 * Batched ingest jobs -> one durable workflow instance per session.
 * Dedupes through IngestCoordinatorDO before spending a workflow run.
 * Batch failures retry via queue redelivery; exhausted retries land on the
 * dead-letter queue configured in wrangler.toml.
 */

import type { Env } from "../types";
import type { SessionIngestParams } from "../workflows/session-ingest-workflow";

export interface IngestQueueMessage {
  params: SessionIngestParams;
  batch_id?: string;
}

export async function handleIngestQueue(
  batch: MessageBatch<IngestQueueMessage>,
  env: Env
): Promise<void> {
  const coordId = env.INGEST_COORDINATOR.idFromName("global");
  const coord = env.INGEST_COORDINATOR.get(coordId);

  const checkRes = await coord.fetch("https://do/check", {
    method: "POST",
    body: JSON.stringify({ ids: batch.messages.map((m) => m.body.params.session_id) }),
  });
  const { unseen } = (await checkRes.json()) as { unseen: string[] };
  const unseenSet = new Set(unseen);

  for (const msg of batch.messages) {
    const { params, batch_id } = msg.body;
    if (!unseenSet.has(params.session_id)) {
      msg.ack();
      continue;
    }
    try {
      await env.SESSION_INGEST_WORKFLOW.create({
        id: `ingest-${params.session_id}`,
        params: { ...params, batch_id },
      });
      msg.ack();
    } catch (e) {
      msg.retry({ delaySeconds: 30 });
    }
  }
}
