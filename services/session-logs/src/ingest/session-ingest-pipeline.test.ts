import { describe, expect, it } from "vitest";
import type { ObjectStore, SqlStore, VectorIndex } from "@spineworkspace/contracts/infrastructure";
import { persistRawSession, sessionIngestR2Key } from "./session-ingest-pipeline";
import type { SessionIngestParams } from "./session-ingest-types";

const baseParams: SessionIngestParams = {
  session_id: "sess-1",
  source: "native",
  metadata: {
    title: "Test",
    datetime: "2026-10-05T00:00:00Z",
    timestamp: 1,
    date: "2026-10-05",
    message_count: 1,
    participants: [],
    duration_seconds: null,
    original_path: "/tmp/x",
    tags: [],
    summary: "",
    metadata: {},
  },
  messages: [{ role: "user", content: "hi" }],
};

describe("session-ingest-pipeline", () => {
  it("persistRawSession writes via ObjectStore port", async () => {
    const puts: string[] = [];
    const objectStore: ObjectStore = {
      put: async (key: string) => {
        puts.push(key);
        return { key };
      },
      get: async () => null,
      delete: async () => {},
    };
    const key = sessionIngestR2Key(baseParams);
    await persistRawSession({ objectStore, vectorIndex: {} as VectorIndex, sqlStore: {} as SqlStore, embedText: async () => [] }, baseParams, key);
    expect(puts).toEqual([key]);
  });
});
