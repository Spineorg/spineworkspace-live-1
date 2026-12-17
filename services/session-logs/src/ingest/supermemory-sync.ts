/**
 * Curated session-summary sync to Supermemory (runtime invariant #16):
 * tag `spineworkspace`, curated markdown/summaries only — never raw
 * transcript firehose.
 *
 * - Markdown memory sources (Devin `.devin/memory`, etc.): the file body is
 *   already curated markdown, ingested as-is.
 * - Transcript sources (Vibe/ZCode/Codex): a compact summary card only —
 *   title, source, date, participants, message count, first-message preview.
 *
 * Runs only when SUPERMEMORY_API_KEY is set in the environment; failures are
 * logged and never fail local ingestion.
 */
import Supermemory from "supermemory";

/** Structural subset of ParsedSession — avoids importing ingest-local.ts,
 *  which executes ingestion at module load via top-level await. */
export interface SessionSummaryInput {
  id: string;
  source: string;
  date: string;
  title: string;
  message_count: number;
  participants: string[];
  messages: Array<{ role: string; content: string }>;
  raw_content?: string;
  metadata?: Record<string, unknown>;
}

const CONTAINER_TAG = "spineworkspace";
const PREVIEW_MAX = 200;

function firstUserPreview(session: SessionSummaryInput): string {
  const first = session.messages.find((m) => m.role === "user" && m.content.trim());
  return first ? first.content.trim().slice(0, PREVIEW_MAX) : "";
}

function buildCuratedContent(session: SessionSummaryInput): string {
  if (session.raw_content?.trim()) {
    return `CURATED SESSION MARKDOWN — ${session.source} — ${session.date}\nTitle: ${session.title}\n\n${session.raw_content.trim()}`;
  }

  const preview = firstUserPreview(session);
  return [
    `SESSION SUMMARY — ${session.source} — ${session.date}`,
    `Title: ${session.title}`,
    `Participants: ${session.participants.join(", ") || "unknown"}`,
    `Messages: ${session.message_count}`,
    preview ? `Opening request: ${preview}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

export async function syncSessionsToSupermemory(
  sessions: SessionSummaryInput[],
  apiKey = process.env.SUPERMEMORY_API_KEY
): Promise<{ synced: number; failed: number }> {
  if (!apiKey) {
    console.log("Supermemory sync skipped (SUPERMEMORY_API_KEY not set)");
    return { synced: 0, failed: 0 };
  }

  const client = new Supermemory({ apiKey });
  let synced = 0;
  let failed = 0;

  for (const session of sessions) {
    try {
      await client.add({
        content: buildCuratedContent(session),
        containerTag: CONTAINER_TAG,
        taskType: "memory",
        customId: `session-log-${session.source}-${session.id}`.slice(0, 255),
        metadata: {
          kind: "agent_session_summary",
          source: session.source,
          session_id: session.id,
          date: session.date,
          message_count: session.message_count,
          curated: true,
        },
      });
      synced++;
    } catch (err: unknown) {
      failed++;
      console.warn(
        `[Supermemory] session ${session.id} sync failed:`,
        err instanceof Error ? err.message : String(err)
      );
    }
  }

  console.log(`Supermemory sync: ${synced} synced, ${failed} failed (tag: ${CONTAINER_TAG})`);
  return { synced, failed };
}
