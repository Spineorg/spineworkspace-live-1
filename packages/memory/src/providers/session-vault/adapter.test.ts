import { describe, expect, it } from "vitest";
import { INTERNAL_PLATFORM_TENANT_ID } from "@spineworkspace/types";
import { SessionVaultAdapter, SessionVaultError } from "./adapter";
import type { SessionVaultBackend, SessionVaultHit } from "./types";

const HIT: SessionVaultHit = {
  objectKey: "session-logs/codex/sessions/2026/09/15/rollout-x.jsonl",
  chunkId: "chunk291",
  text: "We decided to route connector syncs through the governed pipeline.",
  tool: "codex",
  sessionId: "sess-123",
  distance: 0.42,
  observedAt: "2026-09-15T17:58:57Z",
};

function backend(hits: SessionVaultHit[] = [HIT]): SessionVaultBackend {
  return {
    search: async () => hits,
    getEvidence: async (ref) => (ref.includes(HIT.objectKey) ? HIT : null),
    health: async () => ({ healthy: true }),
  };
}

const adapter = () => new SessionVaultAdapter(backend());

describe("SessionVaultAdapter tenant gate", () => {
  it("refuses customer-tenant access (iw-customer-zero)", async () => {
    await expect(
      adapter().search({ tenantId: "iw-customer-zero", query: "x" })
    ).rejects.toMatchObject({ code: "TENANT_SCOPE" });
  });

  it("refuses unscoped queries (missing/empty tenantId)", async () => {
    await expect(adapter().search({ tenantId: "", query: "x" })).rejects.toBeInstanceOf(
      SessionVaultError
    );
    await expect(
      adapter().retrieve({ tenantId: undefined as unknown as string })
    ).rejects.toMatchObject({ code: "TENANT_REQUIRED" });
  });

  it("serves the internal platform tenant", async () => {
    const out = await adapter().search({
      tenantId: INTERNAL_PLATFORM_TENANT_ID,
      query: "pipeline",
    });
    expect(out).toHaveLength(1);
    expect(out[0].tenantId).toBe(INTERNAL_PLATFORM_TENANT_ID);
  });
});

describe("SessionVaultAdapter read-only surface", () => {
  it("has no write path: remember/relate/forget all refuse", async () => {
    const a = adapter();
    await expect(a.remember({ record: {} as never })).rejects.toMatchObject({ code: "READ_ONLY" });
    await expect(
      a.relate({
        tenantId: INTERNAL_PLATFORM_TENANT_ID,
        fromRecordId: "a",
        toRecordId: "b",
        relation: "x",
      })
    ).rejects.toMatchObject({ code: "READ_ONLY" });
    await expect(
      a.forget({ tenantId: INTERNAL_PLATFORM_TENANT_ID, recordId: "a" })
    ).rejects.toMatchObject({ code: "READ_ONLY" });
  });

  it("declares only L1–L3 (never governed/native levels)", () => {
    expect(adapter().levels).toEqual(["L1", "L2", "L3"]);
  });
});

describe("SessionVaultAdapter normalization", () => {
  it("emits L3 episodic records with vault provenance and no implicit promotion", async () => {
    const [rec] = await adapter().search({
      tenantId: INTERNAL_PLATFORM_TENANT_ID,
      query: "pipeline",
    });
    expect(rec.level).toBe("L3");
    expect(rec.kind).toBe("episodic");
    expect(rec.source).toBe("session-vault");
    expect(rec.generatedBy).toBe("codex");
    expect(rec.episodeId).toBe("sess-123");
    expect(rec.status).toBe("active");
    expect(rec.evidenceRefs).toEqual([
      "session-vault://session-logs/codex/sessions/2026/09/15/rollout-x.jsonl#chunk291",
    ]);
    // confidence derives from distance but level never changes
    expect(rec.confidence).toBeCloseTo(0.58);
  });

  it("normalizes hits into EvidenceItem as historical user_supplied", () => {
    const ev = adapter().toEvidenceItem(HIT);
    expect(ev.authority).toBe("user_supplied");
    expect(ev.freshness).toBe("historical");
    expect(ev.sourceRef).toContain("session-vault://");
  });

  it("returns empty (not degraded) for context-free retrieve", async () => {
    const out = await adapter().retrieve({ tenantId: INTERNAL_PLATFORM_TENANT_ID });
    expect(out).toEqual([]);
  });
});
