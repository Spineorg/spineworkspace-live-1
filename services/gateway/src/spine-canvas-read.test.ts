import { describe, expect, it } from "vitest";

import { routeProjectionRequest, type AuthenticatedProjectionContext } from "./projections";
import type { Env } from "./index";

/**
 * Ingestion lands on the canonical D1 cache (payload, source_connector,
 * valid_until). The canvas payload is this compose response. The read must
 * return only the current row for the verified tenant.
 */
const TENANT = "tenant-from-principal";

const owner: AuthenticatedProjectionContext = {
  tenantId: TENANT,
  workspaceId: "ws-tenant-from-principal",
  principalId: "principal-from-session",
  hostname: "app.spineworkspace.com",
  roleIds: ["owner"],
  departmentIds: ["account-success", "personal"],
  industryId: null,
  policySnapshotId: "membership-v1",
  permissions: ["common:read", "work:read", "context:read"],
  entitlements: ["account-success-workbench", "personal-workbench"],
  effectiveCapabilities: ["*"],
  fieldPolicy: { allowedFieldIds: ["*"], deniedFieldIds: [] },
  contextLimits: {
    maxEntities: 100,
    maxRelationships: 50,
    relationshipDepth: 1,
    maxFields: 40,
    maxContextBytes: 131_072,
  },
  interaction: { materialSignal: false, pendingProposalId: null, canApprovePendingProposal: false },
  executableBindings: [],
};

const canonicalColumns = [
  "id",
  "canonical_id",
  "entity_type",
  "tenant_id",
  "name",
  "status",
  "payload",
  "source_connector",
  "source_record_id",
  "evidence_refs",
  "valid_until",
  "created_at",
  "updated_at",
].map((name) => ({ name }));

const spineRows = [
  {
    id: "ver-current",
    canonical_id: "acct-acme",
    entity_type: "Account",
    tenant_id: TENANT,
    name: "Acme",
    status: "active",
    payload: JSON.stringify({ arr: 42000 }),
    source_tool: "hubspot",
    source_id: "hs-9",
    evidence_refs: JSON.stringify([
      {
        source_connector: "hubspot",
        source_field: "companies",
        observed_at: "2026-10-10T00:00:00.000Z",
        confidence: 0.9,
      },
    ]),
    valid_until: null,
    created_at: 1790000000,
    updated_at: 1790000100,
  },
  {
    id: "ver-old",
    canonical_id: "acct-acme-old",
    entity_type: "Account",
    tenant_id: TENANT,
    name: "Old Acme",
    status: "active",
    payload: JSON.stringify({ arr: 1 }),
    source_tool: "hubspot",
    source_id: "hs-old",
    evidence_refs: "[]",
    valid_until: 1780000000,
    created_at: 1780000000,
    updated_at: 1780000000,
  },
  {
    id: "ver-other",
    canonical_id: "acct-other",
    entity_type: "Account",
    tenant_id: "tenant-other",
    name: "Other Co",
    status: "active",
    payload: JSON.stringify({ arr: 9 }),
    source_tool: "salesforce",
    source_id: "sf-1",
    evidence_refs: "[]",
    valid_until: null,
    created_at: 1790000000,
    updated_at: 1790000000,
  },
];

function spineCache() {
  return {
    prepare(sql: string) {
      const run = (args: unknown[]) => {
        if (sql.includes("PRAGMA table_info")) return { results: canonicalColumns };
        if (sql.includes("FROM spine_entities") && sql.includes("lower(entity_type)")) {
          const tenantId = args[0];
          const currentOnly = sql.includes("valid_until IS NULL");
          return {
            results: spineRows.filter(
              (row) => row.tenant_id === tenantId && (!currentOnly || row.valid_until == null)
            ),
          };
        }
        return { results: [] as unknown[] };
      };
      const statement = {
        all: () => Promise.resolve(run([])),
        first: () => Promise.resolve(null),
        run: () => Promise.resolve({ success: true, meta: { changes: 0 } }),
        bind(...args: unknown[]) {
          return {
            all: () => Promise.resolve(run(args)),
            first: () => Promise.resolve(null),
            run: () => Promise.resolve({ success: true, meta: { changes: 0 } }),
          };
        },
      };
      return statement;
    },
  };
}

describe("ingested Spine row on the projection canvas payload", () => {
  it("compose returns the current tenant account and drops other tenants and old versions", async () => {
    const env = { DB: spineCache() } as unknown as Env;
    const response = await routeProjectionRequest(
      new Request(
        "https://gateway.test.spineworkspace.com/api/v1/projections/compose/account-success?view=accounts&projection=account-success"
      ),
      env,
      owner
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      workbench: {
        tenant_id: string;
        entities: Record<string, Array<Record<string, unknown>>>;
        provenance: { spine_read_path: string; source_tenants: string[] };
      };
    };
    const entities = Object.values(body.workbench.entities).flat();
    expect(body.workbench.tenant_id).toBe(TENANT);
    expect(body.workbench.provenance.spine_read_path).toBe("d1");
    expect(body.workbench.provenance.source_tenants).toEqual([TENANT]);
    expect(entities.map((entity) => entity.name)).toEqual(["Acme"]);
    expect(entities[0]).toMatchObject({
      id: "acct-acme",
      source_tool: "hubspot",
      source_id: "hs-9",
      metadata: { arr: 42000 },
      provenance: { source_tool_id: "hubspot", raw_id: "companies" },
    });
    expect(JSON.stringify(body)).not.toContain("Other Co");
    expect(JSON.stringify(body)).not.toContain("Old Acme");
  });
});
