import { describe, expect, it } from "vitest";
import {
  BOOK_OF_RECORDS_VIEWS,
  FABRIC_LAYERS,
  FILE_MODES,
  HOST_EVIDENCE_TOOL,
  TRUST_LEVELS,
  type BookOfRecordsIngestEnvelope,
  type DelegatedTask,
  type FabricObject,
  type HostEvidenceSubmission,
} from "./multimodal-fabric";

describe("multimodal-fabric contract", () => {
  it("defines all five fabric layers and three file storage modes", () => {
    expect(FABRIC_LAYERS.map((l) => l.id)).toEqual([
      "canonical-records",
      "knowledge-memory",
      "artifacts-files",
      "tasks-delegation",
      "audit-evidence",
    ]);
    expect(FILE_MODES.map((m) => m.id)).toEqual(["referenced", "managed", "derived"]);
  });

  it("defines the 5-tier trust hierarchy and host evidence tool identifier", () => {
    expect(TRUST_LEVELS.map((t) => t.id)).toEqual([
      "provider-verified",
      "human-verified",
      "host-attested",
      "host-reported",
      "ai-derived",
    ]);
    expect(HOST_EVIDENCE_TOOL).toBe("submit_host_evidence");
  });

  it("supports typed FabricObject, HostEvidenceSubmission, and DelegatedTask records", () => {
    const obj: FabricObject = {
      objectId: "obj_01",
      tenantId: "tnt_01",
      workspaceId: "wsp_01",
      source: { provider: "google-drive", connectionId: "conn_1", externalId: "file_99" },
      content: { filename: "qbr.pdf", mimeType: "application/pdf", sizeBytes: 1024 },
      context: { entityIds: ["org_01"], classification: ["qbr"], tags: ["enterprise"] },
      processing: { extractionStatus: "done", indexingStatus: "done" },
      governance: {
        accessPolicyId: "pol_read",
        retentionPolicyId: "ret_365",
        provenanceId: "prov_01",
      },
      storageMode: "referenced",
      createdAt: "2026-11-28T00:00:00Z",
      observedAt: "2026-11-28T00:00:00Z",
    };

    const submission: HostEvidenceSubmission = {
      capabilityId: "cap_sync",
      source: {
        provider: "cursor-mcp",
        host: "cursor",
        sourceAccountRef: "acct_1",
        executionMode: "host-mediated",
      },
      evidence: {
        observedAt: "2026-11-28T00:00:00Z",
        schemaVersion: "1.0",
        trust: "host-attested",
        records: [{ externalId: "ext_1", title: "QBR note", summary: "Reviewed renewal plan" }],
      },
      idempotencyKey: "idem_1",
    };

    const task: DelegatedTask = {
      taskId: "tsk_1",
      capabilityId: "cap_sync",
      status: "completed",
      runtimeId: "builder-gateway",
    };

    expect(obj.storageMode).toBe("referenced");
    expect(submission.evidence.trust).toBe("host-attested");
    expect(task.status).toBe("completed");
  });

  it("defines RLS-enforced Book of Records views and ingest envelopes", () => {
    expect(BOOK_OF_RECORDS_VIEWS.map((v) => v.viewName)).toEqual([
      "accounts_book_of_records_v1",
      "revenue_book_of_records_v1",
      "renewals_book_of_records_v1",
      "support_book_of_records_v1",
    ]);
    expect(BOOK_OF_RECORDS_VIEWS.every((v) => v.rlsEnforced)).toBe(true);

    const envelope: BookOfRecordsIngestEnvelope = {
      ingestId: "ing_01",
      tenantId: "tnt_01",
      workspaceId: "wsp_01",
      domain: "accounts",
      sourceProvider: "hubspot",
      sourceRecordId: "hs_123",
      canonicalEntityId: "org_01",
      trust: "provider-verified",
      payloadHash: "sha256:abc",
      observedAt: "2026-11-28T06:45:00Z",
    };
    expect(envelope.domain).toBe("accounts");
  });
});
