import { describe, expect, it } from "vitest";
import { SchemaInvarianceViolationError } from "./account-base-schema.js";
import {
  BASE_SPINE_ENTITY_TYPES,
  createInitialBaseTenantSchema,
  propagateDataAndAdaptTenantSchema,
  type DataPropagationInput,
} from "./adaptive-schema-manager.js";

const INITIAL = "2026-11-27T00:00:00Z";
const FIRST = "2026-11-27T01:00:00Z";
const SECOND = "2026-11-27T02:00:00Z";
const base = () =>
  createInitialBaseTenantSchema({ tenantId: "tenant-a", workspaceId: "ws-a", now: INITIAL });
const observation: DataPropagationInput = {
  connectorId: "Cloudflare",
  entityTypes: ["System", "Deployment"],
  domains: ["ITAdmin", "Engineering"],
  capabilities: ["service-read"],
  industryVertical: "saas",
  attributes: { mapping: { source: "workers", version: 1 }, supportsBindings: true },
  rawPayloadId: "sample-a",
  confidenceScore: 0.9,
  propagatedAt: FIRST,
};

describe("adaptive propagation", () => {
  it("keeps the same version and provenance when only transport metadata or object order changes", () => {
    const current = propagateDataAndAdaptTenantSchema(base(), observation);
    const replay = propagateDataAndAdaptTenantSchema(current, {
      ...observation,
      connectorId: "cloudflare",
      entityTypes: ["deployment", "system", "system"],
      domains: ["engineering", "itadmin"],
      attributes: { supportsBindings: true, mapping: { version: 1, source: "workers" } },
      rawPayloadId: "sample-b",
      confidenceScore: 0.95,
      propagatedAt: SECOND,
    });
    expect(replay).toBe(current);
    expect(replay.schemaVersion).toBe("1.0.1");
    expect(replay.updatedAt).toBe(FIRST);
    expect(replay.extensions.cloudflare.provenance?.raw_payload_id).toBe("sample-a");
  });

  it("applies a shallow namespace patch while keeping omitted attributes and other namespaces", () => {
    const initial = base();
    const adapted = propagateDataAndAdaptTenantSchema(initial, observation);
    const current = propagateDataAndAdaptTenantSchema(adapted, {
      connectorId: "bitbucket",
      attributes: { repositoryMapping: "repository" },
      propagatedAt: FIRST,
    });
    const next = propagateDataAndAdaptTenantSchema(current, {
      connectorId: "cloudflare",
      entityTypes: ["Asset"],
      attributes: { mapping: { version: 2 }, linkType: null },
      rawPayloadId: "sample-c",
      propagatedAt: SECOND,
    });
    expect(next.schemaVersion).toBe("1.0.3");
    expect(next.adaptationCount).toBe(3);
    expect(next.entityTypes).toEqual(expect.arrayContaining([...BASE_SPINE_ENTITY_TYPES, "asset"]));
    expect(next.extensions.cloudflare).toMatchObject({
      attributes: { mapping: { version: 2 }, supportsBindings: true, linkType: null },
      last_updated_at: SECOND,
      provenance: { raw_payload_id: "sample-c" },
    });
    expect(next.extensions.cloudflare.attributes.mapping).toEqual({ version: 2 });
    expect(next.extensions.bitbucket).toBe(current.extensions.bitbucket);
    expect(current.extensions.cloudflare.attributes.mapping).toEqual({
      source: "workers",
      version: 1,
    });
    expect(initial.extensions).toEqual({});
    expect(next).toMatchObject({ tenantId: "tenant-a", workspaceId: "ws-a", createdAt: INITIAL });
  });

  it("does not erase attributes on an empty patch and versions an intentional attribute-only change", () => {
    const current = propagateDataAndAdaptTenantSchema(base(), observation);
    const omitted = propagateDataAndAdaptTenantSchema(current, { connectorId: "cloudflare" });
    const unchanged = propagateDataAndAdaptTenantSchema(current, {
      connectorId: "cloudflare",
      attributes: { supportsBindings: undefined },
    });
    const changed = propagateDataAndAdaptTenantSchema(current, {
      connectorId: "cloudflare",
      attributes: { supportsBindings: false },
    });
    expect(omitted).toBe(current);
    expect(unchanged).toBe(current);
    expect(changed.schemaVersion).toBe("1.0.2");
    expect(changed.extensions.cloudflare.attributes).toEqual({
      ...observation.attributes,
      supportsBindings: false,
    });
  });

  it("rejects a distinct connector claiming an already-owned namespace after normalization", () => {
    const current = propagateDataAndAdaptTenantSchema(base(), observation);
    expect(() =>
      propagateDataAndAdaptTenantSchema(current, {
        connectorId: "unrelated-source",
        namespace: " Cloudflare ",
      })
    ).toThrow(SchemaInvarianceViolationError);
    expect(current.extensions.cloudflare.connector_source).toBe("cloudflare");
  });
});
