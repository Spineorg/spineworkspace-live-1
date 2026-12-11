import { describe, expect, it } from "vitest";
import {
  observationToCanonical,
  persistInfrastructureObservation,
  type InfrastructureObservation,
} from "./observation";

const WORKSPACE = "ws-engineering";
const base = (overrides: Partial<InfrastructureObservation> = {}): InfrastructureObservation => ({
  tenantId: "tenant-internal",
  provider: "cloudflare",
  observedAt: "2026-12-02T11:35:52.438Z",
  evidenceRef: "cloudflare:deployment:3b26d866-5d8a-4c62-9471-ea356ae8d8fa",
  resource: { kind: "worker", externalId: "spineworkspace-hermes", name: "Spine Hermes runtime" },
  deployment: {
    id: "3b26d866-5d8a-4c62-9471-ea356ae8d8fa",
    versionId: "c5495e39",
    deployedAt: "2026-12-02T11:06:08.284Z",
    percentage: 100,
  },
  dependencies: [
    { kind: "service", externalId: "spineworkspace-pipeline" },
    { kind: "service", externalId: "spineworkspace-govern" },
  ],
  attributes: { bindingCount: 18, secretBindingCount: 2, metadataReadback: true },
  ...overrides,
});

describe("infrastructure observation → canonical context", () => {
  it("maps a readback to Assets and depends_on edges without inventing a new root type", async () => {
    const result = await observationToCanonical(base(), WORKSPACE);
    expect(result.records).toHaveLength(3);
    expect(result.records.map((record) => record.type)).toEqual(["worker", "service", "service"]);
    expect(result.records[0].data).toMatchObject({
      name: "Spine Hermes runtime",
      resource_kind: "worker",
      provider: "cloudflare",
      external_id: "spineworkspace-hermes",
      bindingCount: 18,
      metadataReadback: true,
      deployment: { versionId: "c5495e39", percentage: 100 },
    });
    // A dependency's own attributes are never borrowed from the subject.
    expect(result.records[1].data).not.toHaveProperty("bindingCount");
    expect(result.relationships).toHaveLength(2);
    expect(result.relationships.every((edge) => edge.relationType === "depends_on")).toBe(true);
    expect(result.relationships.every((edge) => edge.fromType === "Asset")).toBe(true);
    expect(new Set(result.relationships.map((edge) => edge.toCanonicalId)).size).toBe(2);
  });

  it("collapses a repeated dependency into one edge", async () => {
    const result = await observationToCanonical(
      base({
        dependencies: [
          { kind: "service", externalId: "spineworkspace-pipeline" },
          { kind: "service", externalId: "spineworkspace-pipeline" },
        ],
      }),
      WORKSPACE
    );
    // Two identical references are one node and one edge, not a duplicate.
    expect(result.records).toHaveLength(2);
    expect(result.relationships).toHaveLength(1);
    expect(result.relationships[0].relationType).toBe("depends_on");
  });

  it("distinguishes two resources that share an identifier but not a kind", async () => {
    const result = await observationToCanonical(
      base({
        dependencies: [
          { kind: "service", externalId: "shared-name" },
          { kind: "worker", externalId: "shared-name" },
        ],
      }),
      WORKSPACE
    );
    expect(result.records).toHaveLength(3);
    expect(new Set(result.relationships.map((edge) => edge.toCanonicalId)).size).toBe(2);
  });

  it("replays identical observations to identical intake identities", async () => {
    const first = await observationToCanonical(base(), WORKSPACE);
    const replay = await observationToCanonical(base(), WORKSPACE);
    expect(replay.events).toEqual(first.events);
    expect(replay.relationships).toEqual(first.relationships);
  });

  it("treats a new readback of the same Worker as a new version, not a new Asset", async () => {
    const first = await observationToCanonical(base(), WORKSPACE);
    const next = await observationToCanonical(
      base({
        evidenceRef: "cloudflare:deployment:next",
        deployment: { id: "next", deployedAt: "2026-12-02T12:00:00.000Z" },
      }),
      WORKSPACE
    );
    // The edge survives the new readback; only its provenance moves forward.
    expect(
      next.relationships.map(({ fromCanonicalId, toCanonicalId, relationType }) => ({
        fromCanonicalId,
        toCanonicalId,
        relationType,
      }))
    ).toEqual(
      first.relationships.map(({ fromCanonicalId, toCanonicalId, relationType }) => ({
        fromCanonicalId,
        toCanonicalId,
        relationType,
      }))
    );
    expect(next.relationships[0].metadata.evidence_ref).toBe("cloudflare:deployment:next");
    const subject = (result: typeof first) => result.records[0];
    expect(subject(next).id).toBe(subject(first).id);
    expect(next.events[subject(next).id].id).not.toBe(first.events[subject(first).id].id);
  });

  it("keeps tenants apart even when the provider identifier is the same", async () => {
    const a = await observationToCanonical(base(), WORKSPACE);
    const b = await observationToCanonical(base({ tenantId: "tenant-other" }), WORKSPACE);
    expect(b.relationships[0].fromCanonicalId).not.toBe(a.relationships[0].fromCanonicalId);
  });

  it("fails closed on a secret-shaped attribute key instead of storing or dropping it", async () => {
    await expect(
      observationToCanonical(base({ attributes: { apiToken: "abc" } } as never), WORKSPACE)
    ).rejects.toThrow(/attribute_secret_shaped:apiToken/);
    await expect(
      observationToCanonical(base({ attributes: { oauth_secret_ref: "x" } } as never), WORKSPACE)
    ).rejects.toThrow(/attribute_secret_shaped:oauth_secret_ref/);
    // A harmless key still passes, so the guard is a filter, not a blanket refusal.
    const ok = await observationToCanonical(
      base({ attributes: { readbackMode: "metadata" } }),
      WORKSPACE
    );
    expect((ok.records[0].data as Record<string, unknown>).readbackMode).toBe("metadata");
  });

  it("surfaces an unconfirmed canonical write instead of reporting an observation", async () => {
    const calls: string[] = [];
    await expect(
      persistInfrastructureObservation(
        {
          write: async (record) => {
            calls.push(record.id);
            return { success: false, version: 0, error: "canonical_intake_commit_unconfirmed" };
          },
          upsertRelationship: async () => true,
        },
        base(),
        WORKSPACE
      )
    ).rejects.toThrow(/canonical_write_failed:infra:cloudflare:worker:spineworkspace-hermes/);
    // The dependency writes never run after a failed admission.
    expect(calls).toEqual(["infra:cloudflare:worker:spineworkspace-hermes"]);
  });

  it("separates binding, ownership and dependency edges", async () => {
    const result = await observationToCanonical(
      base({
        owner: { kind: "service", externalId: "spineworkspace-platform" },
        bindings: [
          { kind: "d1_database", externalId: "spineworkspace-spine", mechanism: "d1" },
          { kind: "kv_namespace", externalId: "session-cache", mechanism: "kv" },
        ],
      }),
      WORKSPACE
    );
    const byRelation: Record<string, string[]> = {};
    for (const edge of result.relationships) {
      (byRelation[edge.relationType] ??= []).push(edge.toType);
    }
    expect(byRelation).toEqual({
      depends_on: ["service", "service"],
      uses: ["infra_resource", "infra_resource"],
      part_of: ["service"],
    });
    const bindingEdge = result.relationships.find((edge) => edge.relationType === "uses")!;
    expect(bindingEdge.metadata).toMatchObject({ mechanism: "d1", target_observed: false });
    expect(result.records.map((record) => record.type)).toContain("infra_resource");
  });

  it("keeps provider resource classes on the shared Asset source type", async () => {
    const kinds = [
      "d1_database",
      "r2_bucket",
      "queue",
      "durable_object",
      "workflow",
      "vectorize_index",
      "hyperdrive_config",
      "ai_gateway",
      "cloud_run_service",
      "neon_database",
      "code_repository",
      "composio_connection",
      "agent_registry_entry",
      "mcp_pool",
      "model_gateway",
      "observability_source",
    ] as const;
    for (const kind of kinds) {
      const result = await observationToCanonical(
        base({ resource: { kind, externalId: `${kind}-one` }, dependencies: [] }),
        WORKSPACE
      );
      expect(result.records[0].type).toBe("infra_resource");
      expect(result.records[0].data).toMatchObject({ resource_kind: kind });
      expect(result.relationships).toEqual([]);
    }
  });

  it("records drift between desired and observed state instead of assuming health", async () => {
    const drifted = await observationToCanonical(
      base({
        desiredState: {
          compatibilityDate: "2026-12-01",
          compatibilityFlags: "nodejs_compat",
          cpuMs: 50,
        },
        observedState: {
          compatibilityDate: "2024-12-01",
          compatibilityFlags: "nodejs_compat",
          cpuMs: 50,
        },
      }),
      WORKSPACE
    );
    expect(drifted.records[0].data).toMatchObject({
      drift: [{ field: "compatibilityDate", desired: "2026-12-01", observed: "2024-12-01" }],
    });
    const aligned = await observationToCanonical(
      base({ desiredState: { cpuMs: 50 }, observedState: { cpuMs: 50 } }),
      WORKSPACE
    );
    expect(aligned.records[0].data).toMatchObject({ drift: [] });
    // No desired state declared is not "no drift" claimed by inference.
    const unknowable = await observationToCanonical(base(), WORKSPACE);
    expect(unknowable.records[0].data).toMatchObject({ drift: [] });
  });

  it("refuses to label configuration as executed runtime health", async () => {
    await expect(
      observationToCanonical(base({ verification: "executed" }), WORKSPACE)
    ).rejects.toThrow(/verification_executed_requires_execution_ref/);
    const executed = await observationToCanonical(
      base({ verification: "executed", executionRef: "governed-exec:01J8" }),
      WORKSPACE
    );
    expect(executed.records[0].data).toMatchObject({
      verification: "executed",
      execution_ref: "governed-exec:01J8",
    });
    const declared = await observationToCanonical(base({ verification: "declared" }), WORKSPACE);
    expect(declared.records[0].data).toMatchObject({ verification: "declared" });
    expect(declared.records[0].data).not.toHaveProperty("execution_ref");
    await expect(
      observationToCanonical(base({ environment: "qa" as never }), WORKSPACE)
    ).rejects.toThrow(/environment_invalid/);
    const prod = await observationToCanonical(base({ environment: "prod" }), WORKSPACE);
    expect(prod.records[0].data).toMatchObject({ environment: "prod" });
  });

  it("rejects nested values and missing identity", async () => {
    await expect(
      observationToCanonical(base({ attributes: { nested: { a: 1 } } } as never), WORKSPACE)
    ).rejects.toThrow(/attribute_value_not_scalar/);
    await expect(observationToCanonical(base({ tenantId: "" }), WORKSPACE)).rejects.toThrow(
      /tenant_id_required/
    );
    await expect(
      observationToCanonical(base({ resource: { kind: "worker", externalId: " " } }), WORKSPACE)
    ).rejects.toThrow(/resource_external_id_invalid/);
    await expect(
      observationToCanonical(base({ observedAt: "not-a-date" }), WORKSPACE)
    ).rejects.toThrow(/observed_at_invalid/);
  });
});
