import { describe, it, expect } from "vitest";
import type {
  ProjectionManifestSource,
  ProjectionProfileAuthority,
  ProjectionSourceManifest,
} from "@spineworkspace/workbench-config";

import { adaptiveDepartmentToLegacy, ProjectionEngine } from "./projection-engine";
import type { ProjectionRequest } from "./types";

describe("adaptive department compatibility", () => {
  it.each([
    ["founder", "BIZOPS"],
    ["founderops", "FOUNDER"],
    ["sales", "SALES"],
    ["cs", "CUSTOMER_SUCCESS"],
    ["marketing", "MARKETING"],
    ["content", "MARKETING"],
    ["finance", "FINANCE"],
    ["operations", "BIZOPS"],
    ["businessops", "BIZOPS"],
    ["product", "PRODUCT_ENGINEERING"],
    ["productengineering", "PRODUCT_ENGINEERING"],
    ["engineering", "PRODUCT_ENGINEERING"],
    ["account-success", "CUSTOMER_SUCCESS"],
    ["technical-account-success", "SERVICE"],
    ["business-intelligence", "BIZOPS"],
    ["campaigns", "MARKETING"],
    ["knowledge-management", "BIZOPS"],
    ["revops", "REVOPS"],
    ["support", "SERVICE"],
    ["service", "SERVICE"],
    ["brandstore", "MARKETING"],
    ["book-of-records", "BIZOPS"],
    ["ops", "BIZOPS"],
    ["humanresources", "HUMAN_RESOURCES"],
    ["legal", "LEGAL"],
    ["personal", "PERSONAL"],
  ])("maps %s to %s", (adaptive, legacy) => {
    expect(adaptiveDepartmentToLegacy(adaptive)).toBe(legacy);
  });

  it("fails closed for an unknown adaptive department", () => {
    expect(() => adaptiveDepartmentToLegacy("unknown")).toThrow("UNSUPPORTED_ADAPTIVE_DEPARTMENT");
  });
});

const manifest: ProjectionSourceManifest = {
  id: "sales",
  name: "Sales",
  description: "Sales work",
  homeView: "pipeline",
  views: [
    {
      id: "pipeline",
      label: "Pipeline",
      path: "pipeline",
      kind: "board",
      entity: "deal",
      description: "Pipeline",
    },
  ],
  skills: [],
  agents: [],
  workflows: [],
  capabilityRefs: ["sales_pipeline_intelligence"],
  roleRules: ["sales"],
  industryRules: [],
};

const source: ProjectionManifestSource = {
  resolveProjectionId: (hostname) => (hostname === "sales.spineworkspace.com" ? "sales" : null),
  getProjection: (projectionId) => (projectionId === "sales" ? manifest : null),
};

const adaptiveRequest: ProjectionRequest = {
  tenantId: "tenant-1",
  workspaceId: "workspace-1",
  principalId: "principal-1",
  hostname: "sales.spineworkspace.com",
  roleIds: ["sales"],
  departmentIds: ["sales"],
  industryId: null,
  activeEntityId: null,
  activeWorkId: null,
  policySnapshotId: "policy-1",
  requestedViewPath: "pipeline",
};

const authority: ProjectionProfileAuthority = {
  permissions: ["common:read", "work:read"],
  entitlements: [],
  effectiveCapabilities: ["sales_pipeline_intelligence"],
  fieldPolicy: {
    allowedFieldIds: [
      "name",
      "metadata.public",
      "metadata.parent_id",
      "metadata.amount",
      "metadata.stage",
    ],
    deniedFieldIds: ["secret"],
  },
  contextLimits: {
    maxEntities: 2,
    maxRelationships: 1,
    relationshipDepth: 1,
    maxFields: 5,
    maxContextBytes: 20_000,
  },
  interaction: {
    materialSignal: false,
    pendingProposalId: null,
    canApprovePendingProposal: false,
  },
  executableBindings: [],
};

describe("Projection Engine", () => {
  it("exports ProjectionEngine class", async () => {
    const { ProjectionEngine } = await import("./projection-engine");
    expect(ProjectionEngine).toBeDefined();
  });

  it("exports SharedWorkbench type contract", async () => {
    const types = await import("./types");
    // SharedWorkbench is a type-only export, verify the module loads
    expect(types).toBeDefined();
  });

  it("exports all resolvers and enrichers", async () => {
    const mod = await import("./index");
    expect(mod.ProjectionEngine).toBeDefined();
    expect(mod.EntityAssembler).toBeDefined();
    expect(mod.RelationshipResolver).toBeDefined();
    expect(mod.CapabilityResolver).toBeDefined();
    expect(mod.ReadinessCalculator).toBeDefined();
    expect(mod.KnowledgeEnricher).toBeDefined();
    expect(mod.SignalEnricher).toBeDefined();
    expect(mod.GovernanceEvaluator).toBeDefined();
  });

  it("rejects an adaptive compose without authority before reading Spine", async () => {
    let reads = 0;
    const engine = new ProjectionEngine(
      {
        DB: {
          prepare() {
            reads += 1;
            throw new Error("SPINE_READ");
          },
        },
      },
      source
    );

    await expect(engine.compose(adaptiveRequest)).rejects.toMatchObject({
      code: "PROJECTION_AUTHORITY_REQUIRED",
    });
    expect(reads).toBe(0);
  });

  // Canonical contract: EntityAssembler emits CanonicalEntityEnvelope-derived view
  // models via mapSpineEntitiesToView; the data policy may drop entities (limits)
  // and fields (allowlist + maxFields). Legacy flat fields (source_tool,
  // tenant_id, created_at) no longer exist on the view model.
  it("applies data limits and field redaction under the canonical envelope contract (may drop entities)", async () => {
    const rows = [
      entityRow("e1", "account", { public: "one", secret: "do-not-return" }),
      entityRow("e2", "person", {
        public: "two",
        parent_id: "e1",
        secret: "also-secret",
      }),
      entityRow("e3", "deal", { public: "three", parent_id: "e2" }),
    ];
    const engine = new ProjectionEngine(
      {
        DB: queryDatabase(rows),
        CANONICAL_SPINE_DB: queryDatabase([]),
      },
      source
    );

    const response = await engine.compose(adaptiveRequest, authority);
    const workbenchEntities = Object.values(response.workbench.entities).flat();

    expect(workbenchEntities.map((entity) => entity.id)).toEqual(["e1", "e2"]);
    // Canonical name derivation: payload.name/title when present, else canonical_id
    expect(
      workbenchEntities.every((entity) => typeof entity.name === "string" && entity.name.length > 0)
    ).toBe(true);
    // Field redaction: allowlisted metadata survives, denied fields never surface
    expect(workbenchEntities.some((entity) => (entity.metadata as any)?.public === "one")).toBe(
      true
    );
    expect(JSON.stringify(response.workbench)).not.toContain("do-not-return");
    expect(JSON.stringify(response.workbench)).not.toContain("also-secret");
    expect(response.workbench.relationships).toHaveLength(1);
    expect(response.workbench.twinContext.entities).toEqual(workbenchEntities);
    expect(response.workbench.twinContext.relationships).toEqual(response.workbench.relationships);
    expect(response.workbench.capabilities.map((capability) => capability.id)).toEqual([
      "sales_pipeline_intelligence",
    ]);
    expect(response.workbench.twinContext.active_capabilities).toEqual(
      response.workbench.capabilities
    );
  });

  // Proves the original intent holds when limits are generous: all three entities
  // survive under the canonical envelope contract, with secrets still redacted.
  it("returns the full entity set under the canonical contract when limits do not bind", async () => {
    const rows = [
      entityRow("e1", "account", { public: "one", secret: "do-not-return" }),
      entityRow("e2", "person", { public: "two", parent_id: "e1", secret: "also-secret" }),
      entityRow("e3", "deal", { public: "three", parent_id: "e2" }),
    ];
    const engine = new ProjectionEngine(
      { DB: queryDatabase(rows), CANONICAL_SPINE_DB: queryDatabase([]) },
      source
    );

    const response = await engine.compose(adaptiveRequest, {
      ...authority,
      contextLimits: {
        ...authority.contextLimits,
        maxEntities: 100,
        maxFields: 20,
        maxContextBytes: 100_000,
      },
    });
    const workbenchEntities = Object.values(response.workbench.entities).flat();

    expect(workbenchEntities.map((entity) => entity.id)).toEqual(["e1", "e2", "e3"]);
    expect(JSON.stringify(response.workbench)).toContain("one");
    expect(JSON.stringify(response.workbench)).not.toContain("do-not-return");
    expect(JSON.stringify(response.workbench)).not.toContain("also-secret");
    expect(response.workbench.twinContext.entities).toEqual(workbenchEntities);
  });

  it("fails closed when the mandatory serialized Workbench or Twin envelope exceeds the budget", async () => {
    const engine = new ProjectionEngine(
      { DB: queryDatabase([]), CANONICAL_SPINE_DB: queryDatabase([]) },
      source
    );

    await expect(
      engine.compose(adaptiveRequest, {
        ...authority,
        contextLimits: { ...authority.contextLimits, maxContextBytes: 0 },
      })
    ).rejects.toMatchObject({ code: "PROJECTION_CONTEXT_BUDGET_EXCEEDED" });
  });

  it("trims optional Workbench material against the resolved profile's actual byte floor", async () => {
    const rows = Array.from({ length: 8 }, (_, index) =>
      entityRow(`e${index}`, "account", { public: "x".repeat(500), secret: "denied" })
    );
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).byteLength;
    const emptyResponse = await new ProjectionEngine(
      { DB: queryDatabase([]), CANONICAL_SPINE_DB: queryDatabase([]) },
      source
    ).compose(adaptiveRequest, authority);
    const maxContextBytes = bytes(emptyResponse.workbench) + 1_000;
    const engine = new ProjectionEngine(
      { DB: queryDatabase(rows), CANONICAL_SPINE_DB: queryDatabase([]) },
      source
    );
    const response = await engine.compose(adaptiveRequest, {
      ...authority,
      contextLimits: { ...authority.contextLimits, maxEntities: 8, maxContextBytes },
    });
    expect(bytes(response.workbench)).toBeLessThanOrEqual(maxContextBytes);
    expect(bytes(response.workbench.twinContext)).toBeLessThanOrEqual(maxContextBytes);
    expect(JSON.stringify(response)).not.toContain("denied");
    const remainingIds = response.workbench.timeline.map((event) => event.entity_id);
    expect(remainingIds.length).toBeLessThan(8);
    expect(remainingIds).toEqual(
      Array.from({ length: remainingIds.length }, (_, index) => `e${index}`)
    );
  });

  it("maps legacy entity classes from the resolved projection, not membership order", async () => {
    const engine = new ProjectionEngine(
      { DB: queryDatabase([]), CANONICAL_SPINE_DB: queryDatabase([]) },
      source
    );
    const response = await engine.compose(
      { ...adaptiveRequest, departmentIds: ["founder", "sales"] },
      authority
    );
    expect(response.workbench.profile.projectionId).toBe("sales");
    expect(response.workbench.department).toBe("SALES");
  });

  it("enriches sales workbench with domain-specific sales objectives, KPIs, and live deal metrics", async () => {
    const deals = [
      entityRow("deal-1", "deal", { amount: 250000, stage: "Closed Won" }),
      entityRow("deal-2", "deal", { amount: 150000, stage: "Negotiation" }),
    ];
    const engine = new ProjectionEngine(
      { DB: queryDatabase(deals), CANONICAL_SPINE_DB: queryDatabase([]) },
      source
    );
    const response = await engine.compose(adaptiveRequest, authority);

    expect(response.workbench.business_objectives.length).toBeGreaterThan(0);
    expect(response.workbench.business_objectives[0].name).toContain("Pipeline Quota");

    const pipelineKpi = response.workbench.business_kpis.find(
      (k) => k.metric_key === "pipeline_value" || k.id.includes("pipeline_value")
    );
    expect(pipelineKpi).toBeDefined();
    expect(pipelineKpi?.name).toBe("Total Open Pipeline Value");
    expect(pipelineKpi?.current_value).toBe(400000);
    expect(pipelineKpi?.provenance?.source).toBe("derived");
  });

  it("surfaces first-class canonical KPI records into business_kpis (G-19), additive to computed dimensions", async () => {
    const canonicalKpiRecords = [
      {
        kpi_id: "canon-kpi-nrr",
        tenant_id: "tenant-1",
        metric_name: "Net Revenue Retention",
        metric_key: "nrr",
        value: 118,
        target_value: 115,
        unit: "%",
        trend: "improving",
        direction: "higher_is_better",
        entity_type: "Account",
        last_calculated_at: "2026-02-01T00:00:00.000Z",
      },
    ];
    const engine = new ProjectionEngine(
      {
        DB: queryDatabase([]),
        CANONICAL_SPINE_DB: queryDatabase([]),
        canonicalKpiRecords,
      },
      source
    );
    const response = await engine.compose(adaptiveRequest, authority);

    // Template-derived (computed) KPIs are still present.
    expect(response.workbench.business_kpis.length).toBeGreaterThan(1);

    // The first-class canonical KPI record is surfaced alongside them.
    const canonical = response.workbench.business_kpis.find((k) => k.id === "canon-kpi-nrr");
    expect(canonical).toBeDefined();
    expect(canonical?.name).toBe("Net Revenue Retention");
    expect(canonical?.current_value).toBe(118);
    expect(canonical?.trend).toBe("up");
  });
});

function entityRow(id: string, entityType: string, metadata: Record<string, unknown>) {
  return {
    id,
    entity_type: entityType,
    name: id.toUpperCase(),
    status: "active",
    metadata: JSON.stringify(metadata),
    source_tool: "test",
    source_id: id,
    tenant_id: "tenant-1",
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-02T00:00:00.000Z",
  };
}

function queryDatabase(entityRows: ReturnType<typeof entityRow>[]) {
  const pragmaColumns = [
    { name: "id" },
    { name: "entity_type" },
    { name: "name" },
    { name: "status" },
    { name: "metadata" },
    { name: "source_tool" },
    { name: "source_id" },
    { name: "tenant_id" },
    { name: "created_at" },
    { name: "updated_at" },
  ];

  function statementFor(query: string) {
    const runAll = async () => {
      if (query.includes("PRAGMA table_info")) {
        return { results: pragmaColumns };
      }
      if (query.includes("FROM spine_entities")) {
        return { results: entityRows };
      }
      return { results: [] };
    };

    return {
      all: runAll,
      first: async () => null,
      bind: () => ({
        all: runAll,
        first: async () => null,
      }),
    };
  }

  return {
    prepare(query: string) {
      return statementFor(query);
    },
  };
}
