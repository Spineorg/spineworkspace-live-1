/**
 * Session-logs composition — Cloudflare bindings → infrastructure ports.
 */

import {
  createCloudflareD1SqlStore,
  createCloudflareR2ObjectStore,
  createCloudflareVectorizeIndex,
} from "@spineworkspace/cloudflare-adapters";
import type { SessionIngestPorts } from "../../ingest/session-ingest-pipeline";
import type { VectorizeIndexBinding } from "@spineworkspace/cloudflare-adapters";
import { embedText } from "../../memory/embed";
import type { Env } from "../../types";

export function createSessionIngestPorts(env: Env): SessionIngestPorts {
  return {
    objectStore: createCloudflareR2ObjectStore(env.SESSION_LOGS_R2),
    vectorIndex: createCloudflareVectorizeIndex(env.SESSION_MEMORY_INDEX as unknown as VectorizeIndexBinding),
    sqlStore: createCloudflareD1SqlStore(env.SESSION_LOGS_DB),
    embedText: (text) => embedText({ AI: env.AI }, text),
  };
}
