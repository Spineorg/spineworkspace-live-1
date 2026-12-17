/**
 * Session ingest steps — substrate-neutral (ObjectStore, VectorIndex, SqlStore only).
 */

import type { ObjectStore, SqlStore, VectorIndex } from "@spineworkspace/contracts/infrastructure";
import type { SessionIngestParams } from "./session-ingest-types";

export interface SessionIngestPorts {
  objectStore: ObjectStore;
  vectorIndex: VectorIndex;
  sqlStore: SqlStore;
  embedText: (text: string) => Promise<number[]>;
}

export function sessionIngestR2Key(p: SessionIngestParams): string {
  return `sessions/${p.source}/${p.metadata.date.slice(0, 4)}/${p.metadata.date.slice(5, 7)}/${p.metadata.date.slice(8, 10)}/${p.session_id}.jsonl`;
}

export async function persistRawSession(
  ports: SessionIngestPorts,
  p: SessionIngestParams,
  r2Key: string
): Promise<string> {
  const body = p.raw_content ?? p.messages.map((m) => JSON.stringify(m)).join("\n");
  await ports.objectStore.put(r2Key, new TextEncoder().encode(body), {
    contentType: "application/x-ndjson",
    session_id: p.session_id,
    source: p.source,
  });
  return r2Key;
}

export async function indexSessionD1(
  ports: SessionIngestPorts,
  p: SessionIngestParams,
  r2Key: string
): Promise<void> {
  const now = new Date().toISOString();
  const m = p.metadata;

  await ports.sqlStore
    .prepare(
      `INSERT OR REPLACE INTO session_registry
         (id, source, date, datetime, timestamp, title, message_count, participants_json,
          duration_seconds, path, original_path, tags_json, summary, metadata_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      p.session_id,
      p.source,
      m.date,
      m.datetime,
      m.timestamp,
      m.title,
      m.message_count,
      JSON.stringify(m.participants),
      m.duration_seconds,
      r2Key,
      m.original_path,
      JSON.stringify(m.tags),
      m.summary || null,
      JSON.stringify(m.metadata),
      now,
      now
    )
    .run();

  const insertMsg = ports.sqlStore.prepare(
    `INSERT OR REPLACE INTO session_messages
         (id, session_id, role, content, reasoning_content, tool_calls_json, message_id, timestamp, sequence, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  for (let i = 0; i < p.messages.length; i += 50) {
    const slice = p.messages.slice(i, i + 50);
    await Promise.all(
      slice.map((msg, offset) => {
        const seq = i + offset;
        return insertMsg
          .bind(
            `${p.session_id}-${seq}`,
            p.session_id,
            msg.role,
            msg.content,
            msg.reasoning_content ?? null,
            msg.tool_calls ? JSON.stringify(msg.tool_calls) : null,
            msg.message_id ?? null,
            msg.timestamp ?? m.datetime,
            seq,
            now
          )
          .run();
      })
    );
  }
}

export async function embedSessionVector(
  ports: SessionIngestPorts,
  p: SessionIngestParams,
  embedInput: string
): Promise<boolean> {
  try {
    const vec = await ports.embedText(embedInput);
    await ports.vectorIndex.upsert([
      {
        id: p.session_id,
        values: vec,
        metadata: {
          source: p.source,
          date: p.metadata.date,
          title: p.metadata.title.slice(0, 200),
        },
      },
    ]);
    return true;
  } catch {
    return false;
  }
}
