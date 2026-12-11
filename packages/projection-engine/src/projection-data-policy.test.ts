import { describe, expect, it } from "vitest";

import { applyProjectionDataPolicy, projectionDataBytes } from "./projection-data-policy";
import type { Relationship } from "./types";

const entities = [
  {
    id: "e1",
    entity_type: "account",
    name: "Account One",
    status: "active",
    metadata: {
      public: "visible",
      secret: "top-secret",
      nested: { allowed: "yes", secret: "nested-secret" },
    },
    tenant_id: "tenant-1",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
  },
  {
    id: "e2",
    entity_type: "person",
    name: "Person Two",
    metadata: { public: "two" },
    tenant_id: "tenant-1",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
  },
  {
    id: "e3",
    entity_type: "deal",
    name: "Deal Three",
    metadata: { public: "three" },
    tenant_id: "tenant-1",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
  },
  {
    id: "e4",
    entity_type: "task",
    name: "Task Four",
    metadata: { public: "four" },
    tenant_id: "tenant-1",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
  },
];

const relationships: Relationship[] = [
  {
    source_entity_id: "e1",
    target_entity_id: "e2",
    relationship_type: "next",
    strength: 1,
    source: "spine",
  },
  {
    source_entity_id: "e2",
    target_entity_id: "e3",
    relationship_type: "next",
    strength: 1,
    source: "spine",
  },
  {
    source_entity_id: "e3",
    target_entity_id: "e4",
    relationship_type: "next",
    strength: 1,
    source: "spine",
  },
];

function policy(overrides: Record<string, number> = {}) {
  return {
    fieldPolicy: { allowedFieldIds: ["*"], deniedFieldIds: ["secret"] },
    contextLimits: {
      maxEntities: 4,
      maxRelationships: 3,
      relationshipDepth: 3,
      maxFields: 50,
      maxContextBytes: 20_000,
      ...overrides,
    },
    activeEntityId: "e1",
    permittedCapabilities: ["sales.pipeline.read"],
  };
}

describe("projection data policy", () => {
  it("enforces the authoritative entity limit", () => {
    const result = applyProjectionDataPolicy(
      {
        entities,
        relationships: [],
        signals: [],
        capabilities: [],
        memory: [],
        knowledge: emptyKnowledge(),
      },
      policy({ maxEntities: 2 })
    );

    expect(result.entities.map((entity) => entity.id)).toEqual(["e1", "e2"]);
  });

  it("enforces relationship depth and count from the active entity", () => {
    const depthOne = applyProjectionDataPolicy(
      {
        entities,
        relationships,
        signals: [],
        capabilities: [],
        memory: [],
        knowledge: emptyKnowledge(),
      },
      policy({ relationshipDepth: 1, maxRelationships: 3 })
    );
    expect(depthOne.relationships.map((relationship) => relationship.target_entity_id)).toEqual([
      "e2",
    ]);

    const countOne = applyProjectionDataPolicy(
      {
        entities,
        relationships,
        signals: [],
        capabilities: [],
        memory: [],
        knowledge: emptyKnowledge(),
      },
      policy({ relationshipDepth: 3, maxRelationships: 1 })
    );
    expect(countOne.relationships).toHaveLength(1);
  });

  it("redacts denied fields recursively before returning entity or Twin data", () => {
    const result = applyProjectionDataPolicy(
      {
        entities: [entities[0]],
        relationships: [],
        signals: [],
        capabilities: [],
        memory: [],
        knowledge: emptyKnowledge(),
      },
      policy()
    );

    expect(result.entities[0]).toMatchObject({ id: "e1", name: "Account One" });
    expect(JSON.stringify(result)).not.toContain("top-secret");
    expect(JSON.stringify(result)).not.toContain("nested-secret");
    expect(result.entities[0].metadata).toEqual({
      public: "visible",
      nested: { allowed: "yes" },
    });
  });

  it("enforces maxFields on actual entity fields", () => {
    const result = applyProjectionDataPolicy(
      {
        entities: [entities[0]],
        relationships: [],
        signals: [],
        capabilities: [],
        memory: [],
        knowledge: emptyKnowledge(),
      },
      {
        ...policy({ maxFields: 1 }),
        fieldPolicy: { allowedFieldIds: ["name", "metadata.public"], deniedFieldIds: [] },
      }
    );

    // metadata is always present on the wire shape (required by the
    // WorkbenchProjection contract), even when policy prunes it to empty.
    expect(result.entities[0]).toEqual({
      id: "e1",
      entity_type: "account",
      name: "Account One",
      metadata: {},
    });
  });

  it("filters actual capabilities to server-permitted capability references", () => {
    const result = applyProjectionDataPolicy(
      {
        entities: [],
        relationships: [],
        signals: [],
        capabilities: [
          {
            id: "sales.pipeline.read",
            name: "Read",
            description: "Read",
            category: "sales",
            status: "active",
            required_connectors: [],
            connected_connectors: [],
            metadata: {},
          },
          {
            id: "billing.admin",
            name: "Billing",
            description: "Billing",
            category: "admin",
            status: "active",
            required_connectors: [],
            connected_connectors: [],
            metadata: {},
          },
        ],
        memory: [],
        knowledge: emptyKnowledge(),
      },
      policy()
    );

    expect(result.capabilities.map((capability) => capability.id)).toEqual(["sales.pipeline.read"]);
  });

  it("applies the byte budget after redaction without leaking truncated fields", () => {
    const oversized = entities.map((entity) => ({
      ...entity,
      metadata: { public: "x".repeat(400), secret: "never-return-this" },
    }));
    const result = applyProjectionDataPolicy(
      {
        entities: oversized,
        relationships,
        signals: [],
        capabilities: [],
        memory: [],
        knowledge: emptyKnowledge(),
      },
      policy({ maxContextBytes: 360 })
    );

    expect(projectionDataBytes(result)).toBeLessThanOrEqual(360);
    expect(JSON.stringify(result)).not.toContain("never-return-this");
  });
});

function emptyKnowledge() {
  return {
    topic_summaries: [],
    learnings: [],
    recent_conversations: [],
    embeddings_available: false,
  };
}
