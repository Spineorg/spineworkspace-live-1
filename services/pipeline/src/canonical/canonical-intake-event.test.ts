import { describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { CanonicalSpineWriter } from "./canonical-writer";
import { writeCanonicalIntakeEvent, type CanonicalIntakePayload } from "./canonical-intake-event";

const event = { id: "a".repeat(64), hash: "b".repeat(64), workspaceId: "workspace-a" };
const record = {
  id: "row-a",
  tenant_id: "tenant-a",
  type: "account",
  source_tool: "hubspot",
  source_id: "company-a",
  data: { name: "Fixture" },
};

describe("admitted canonical event boundary", () => {
  it.each([
    { ...event, id: "" },
    { ...event, id: "A".repeat(64) },
    { ...event, hash: "wrong" },
    { ...event, workspaceId: "   " },
    { ...event, workspaceId: "w".repeat(257) },
  ])("rejects malformed admitted identity before any database call", async (inputEvent) => {
    const sql = vi.fn(async () => []);
    const result = await new CanonicalSpineWriter(sql).write(record, { inputEvent });
    expect(result).toMatchObject({
      success: false,
      neon_written: false,
      error: "canonical_intake_identity_invalid",
    });
    expect(sql).not.toHaveBeenCalled();
  });

  it("does not expose provider contents in database diagnostics", async () => {
    const sql = vi.fn(async () => {
      throw new Error("fixture database error: customer-private-payload");
    });
    const result = await new CanonicalSpineWriter(sql).write(record, { inputEvent: event });
    expect(result.error).toBe("canonical_intake_commit_unconfirmed");
    expect(JSON.stringify(result)).not.toContain("customer-private-payload");
    expect(sql).toHaveBeenCalledTimes(1);
  });

  it.each([{ rows: [] }, { rows: [{}] }, { rows: [{ replayed: "true" }] }])(
    "rejects malformed command acknowledgement before readback or handoff",
    async ({ rows }) => {
      const sql = vi.fn(async () => rows);
      expect(
        await new CanonicalSpineWriter(sql).write(record, { inputEvent: event })
      ).toMatchObject({ success: false, error: "canonical_intake_commit_unconfirmed" });
      expect(sql).toHaveBeenCalledTimes(1);
    }
  );

  it("requires independent canonical readback even after an accepted command", async () => {
    const sql = vi
      .fn()
      .mockResolvedValueOnce([{ replayed: false }])
      .mockResolvedValueOnce([]);
    expect(await new CanonicalSpineWriter(sql).write(record, { inputEvent: event })).toMatchObject({
      success: false,
      error: "canonical_intake_readback_unconfirmed",
    });
    expect(sql).toHaveBeenCalledTimes(2);
  });
});

describe("retained canonical cache handoff contents", () => {
  const payload: CanonicalIntakePayload = {
    tenant_id: "tenant-a",
    canonical_id: "account:fixture",
    entity_type: "Account",
    name: "Fixture",
    status: "active",
    domain: null,
    industry: null,
    role: null,
    department: null,
    data: { name: "Caller contents" },
    canonical_fields: {},
    field_resolutions: [],
    mapping_version_id: null,
    mapping_version_hash: null,
    source_connector: "hubspot",
    source_record_id: "company-a",
    actor_id: "fixture-actor",
    correlation_id: "fixture-trace",
    evidence_refs: [],
  };
  const committedAt = "2026-11-11T08:00:00.000Z";
  const retained = {
    tenant_id: payload.tenant_id,
    workspace_id: event.workspaceId,
    event_id: event.id,
    event_hash: event.hash,
    canonical_id: payload.canonical_id,
    entity_type: payload.entity_type,
    entity_version: 2,
    outbox_id: `intake-${createHash("sha256")
      .update(JSON.stringify([payload.tenant_id, event.id]))
      .digest("hex")}`,
    committed_at: committedAt,
    canonical_evidence_refs: "[]",
    promotion_event: {
      event: "spine.written",
      tenant_id: payload.tenant_id,
      entity_id: payload.canonical_id,
      entity_type: payload.entity_type,
      source: "hubspot",
      written_at: committedAt,
      data: { name: "Retained contents" },
    },
  };
  it("returns independently read committed data even when replay caller contents differ", async () => {
    const sql = vi
      .fn()
      .mockResolvedValueOnce([{ replayed: true }])
      .mockResolvedValueOnce([retained]);
    const result = await writeCanonicalIntakeEvent(sql, undefined, event, payload);
    expect(result).toMatchObject({
      input_event_replayed: true,
      canonical_data: { name: "Retained contents" },
    });
    expect(sql.mock.calls[1][0].join("")).toContain(
      "e.payload::jsonb = r.promotion_event -> 'data'"
    );
    expect(sql.mock.calls[1][0].join("")).toContain("p.data = r.promotion_event -> 'data'");
  });
  it.each([
    { ...retained, tenant_id: "other" },
    { ...retained, workspace_id: "other" },
    { ...retained, event_hash: "c".repeat(64) },
    { ...retained, entity_type: "Person" },
    { ...retained, promotion_event: { ...retained.promotion_event, tenant_id: "other" } },
    { ...retained, promotion_event: { ...retained.promotion_event, source: "other" } },
    {
      ...retained,
      promotion_event: { ...retained.promotion_event, written_at: "2026-11-12T08:00:00.000Z" },
    },
    { ...retained, promotion_event: { ...retained.promotion_event, data: null } },
    { ...retained, promotion_event: { ...retained.promotion_event, data: [] } },
  ])("rejects mismatched or missing retained contents before cache handoff", async (receipt) => {
    const sql = vi
      .fn()
      .mockResolvedValueOnce([{ replayed: true }])
      .mockResolvedValueOnce([receipt]);
    await expect(writeCanonicalIntakeEvent(sql, undefined, event, payload)).rejects.toThrow(
      "canonical_intake_readback_unconfirmed"
    );
  });
});
