/**
 * Session Ingest Workflow
 *
 * Durable per-session pipeline — each ingest gets its own workflow instance so
 * retries, backoff, and crash recovery are handled by the platform, not code.
 *
 * Steps:
 *   1. persist-raw      -> raw JSONL into R2 (ObjectStore port)
 *   2. index-d1         -> session + message rows into D1 (SqlStore port)
 *   3. embed            -> Workers AI embedding -> Vectorize upsert (VectorIndex port)
 *   4. cache            -> KV index keys
 *   5. memory-update    -> SessionMemoryDO hot window + coordinator watermark
 *
 * Doctrine: this pipeline writes SESSION memory only. Canonical organizational
 * memory promotion belongs to services/pipeline/memory-promoter.
 */

import { WorkflowEntrypoint, WorkflowStep, WorkflowEvent } from "cloudflare:workers";
import type { Env } from "../types";
import { sessionEmbedText } from "../memory/embed";
import {
  embedSessionVector,
  indexSessionD1,
  persistRawSession,
  sessionIngestR2Key,
} from "../ingest/session-ingest-pipeline";
import { createSessionIngestPorts } from "../runtime/cloudflare/session-ingest-ports";
import type { SessionIngestParams } from "../ingest/session-ingest-types";

export type { SessionIngestParams };

export class SessionIngestWorkflow extends WorkflowEntrypoint<Env, SessionIngestParams> {
  async run(event: WorkflowEvent<SessionIngestParams>, step: WorkflowStep) {
    const p = event.payload;
    const ports = createSessionIngestPorts(this.env);
    const r2Key = sessionIngestR2Key(p);

    await step.do("persist-raw", () => persistRawSession(ports, p, r2Key));

    await step.do("index-d1", () => indexSessionD1(ports, p, r2Key));

    const embedded = await step.do("embed", async () => {
      const firstUser = p.messages.find((m) => m.role === "user")?.content;
      const embedInput = sessionEmbedText({
        title: p.metadata.title,
        summary: p.metadata.summary,
        firstMessage: firstUser,
        source: p.source,
      });
      return embedSessionVector(ports, p, embedInput);
    });

    await step.do("cache", async () => {
      const idxKey = `index:by_source:${p.source}`;
      const existing = (await this.env.SESSION_LOGS_KV.get<string[]>(idxKey, "json")) ?? [];
      await this.env.SESSION_LOGS_KV.put(
        idxKey,
        JSON.stringify(
          [p.session_id, ...existing.filter((id) => id !== p.session_id)].slice(0, 500)
        )
      );
      await this.env.SESSION_LOGS_KV.put(
        `session:${p.session_id}`,
        JSON.stringify({ ...p.metadata, path: r2Key, source: p.source, embedded })
      );
    });

    await step.do("memory-update", async () => {
      const memId = this.env.SESSION_MEMORY.idFromName(p.source);
      await this.env.SESSION_MEMORY.get(memId).fetch("https://do/update", {
        method: "POST",
        body: JSON.stringify({
          id: p.session_id,
          title: p.metadata.title,
          datetime: p.metadata.datetime,
          message_count: p.metadata.message_count,
          embedded,
          source: p.source,
        }),
      });
      const coordId = this.env.INGEST_COORDINATOR.idFromName("global");
      await this.env.INGEST_COORDINATOR.get(coordId).fetch("https://do/mark", {
        method: "POST",
        body: JSON.stringify({ id: p.session_id, source: p.source, datetime: p.metadata.datetime }),
      });
      if (p.batch_id) {
        await this.env.INGEST_COORDINATOR.get(coordId).fetch("https://do/batch/done", {
          method: "POST",
          body: JSON.stringify({ batch_id: p.batch_id }),
        });
      }
    });

    return { session_id: p.session_id, path: r2Key, embedded };
  }
}
