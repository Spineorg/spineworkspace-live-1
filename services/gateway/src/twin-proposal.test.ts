import { describe, expect, it, vi } from "vitest";
import { routeTwinProposalRequest } from "./twin-proposal";

const actor = { tenantId: "tenant-cz", userId: "user-founder", role: "owner" };

interface Row {
  [key: string]: unknown;
}

function createDb(options: { integrations?: Row[]; connectedConnectors?: string[]; entities?: Row[] } = {}) {
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => ({
        all: vi.fn(async () => {
          if (sql.includes("FROM tenant_integrations")) {
            return { results: options.integrations || [] };
          }
          return { results: [] };
        }),
        first: vi.fn(async () => {
          if (sql.includes("FROM tenant_spine_config")) {
            return {
              connected_connectors: JSON.stringify(options.connectedConnectors || []),
              schema_version: "v9",
              updated_at: "2026-09-24T00:00:00Z",
            };
          }
          if (sql.includes("FROM active_work_context")) return null;
          if (sql.includes("FROM spine_entities")) {
            return (
              options.entities?.find(
                (e) =>
                  e.tenant_id === binds[0] &&
                  e.entity_type === "work" &&
                  (e.id === binds[1] || e.source_id === binds[2])
              ) || null
            );
          }
          return null;
        }),
      }),
    })),
  } as unknown as D1Database;
}

const managedIntegrations = [
  {
    provider_config_key: "github",
    nango_connection_id: "managed:github:NirmalPrinceJ",
    status: "active",
    metadata: JSON.stringify({ host: "devin" }),
  },
  {
    provider_config_key: "cloudflare-api",
    nango_connection_id: "managed:cloudflare-api:spineworkspace",
    status: "active",
    metadata: JSON.stringify({ host: "devin" }),
  },
];

const permit = ["github", "cloudflare-api", "devin"];

function proposeRequest(body: unknown): Request {
  return new Request("https://gw/api/v1/twin/propose", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

const productionHealthWork = {
  id: "ent_work_cz_production_health",
  tenant_id: "tenant-cz",
  entity_type: "work",
  name: "Production Deployment Health",
  status: "attention_required",
  data: JSON.stringify({
    objective: "Keep the production SpineWorkspace deployment aligned with canonical main.",
    providers: ["github", "cloudflare-api"],
    finding: "Production deployment is disabled and not aligned with canonical main.",
    proposed_action: {
      kind: "deployment.drift.verify",
      target: "Production Deployment Health — production deployment vs canonical main",
      params: { branch: "main" },
      capabilities: ["repo.read", "infrastructure.inspect"],
    },
    last_execution: { handoff_id: "635b84f8", status: "partial", host: "devin", observed_at: "2026-09-24T08:40:00Z" },
  }),
};

describe("Twin proposal", () => {
  it("honors an authored deployment verification through activated managed capabilities", async () => {
    const db = createDb({
      integrations: managedIntegrations,
      connectedConnectors: permit,
      entities: [productionHealthWork],
    });
    const res = await routeTwinProposalRequest(
      proposeRequest({ work_id: "ent_work_cz_production_health" }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as { proposal: Record<string, unknown> };
    const p = body.proposal;
    expect(p.intent).toBe("Verify production deployment against canonical main");
    expect(p.capabilities).toEqual(["repo.read", "infrastructure.inspect"]);
    expect((p.governance as { approval: string }).approval).toBe("auto_read");
    const routes = p.resolved_routes as { provider: string; adapter: string }[];
    expect(routes.every((r) => r.adapter === "managed")).toBe(true);
    // the proposal IS the prepare body — the seam is literal
    const prep = p.prepare_body as { work: { id: string }; capabilities: string[] };
    expect(prep.work.id).toBe("ent_work_cz_production_health");
    expect(prep.capabilities).toEqual(["repo.read", "infrastructure.inspect"]);
    expect(String(p.rationale)).toContain("disabled and not aligned");
  });

  it("returns 404 for unknown work", async () => {
    const db = createDb({ integrations: managedIntegrations, connectedConnectors: permit });
    const res = await routeTwinProposalRequest(
      proposeRequest({ work_id: "ent_work_missing" }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(404);
  });

  it("returns an explicitly non-executable proposal when no capability is bound for the Work", async () => {
    const db = createDb({
      integrations: managedIntegrations,
      connectedConnectors: permit,
      entities: [
        {
          id: "ent_work_hr_review",
          tenant_id: "tenant-cz",
          entity_type: "work",
          name: "Q4 HR review",
          status: "in_progress",
          data: JSON.stringify({ providers: ["hr"], objective: "review banding" }),
        },
      ],
    });
    const res = await routeTwinProposalRequest(
      proposeRequest({ work_id: "ent_work_hr_review" }),
      { DB: db },
      actor
    );
    const body = (await res!.json()) as {
      proposal: { executable: boolean; non_executable_reason: string; capabilities: string[]; prepare_body: unknown; governance: { approval: string } };
      reason: string;
    };
    expect(body.reason).toBe("no_bound_capability");
    expect(body.proposal.executable).toBe(false);
    expect(body.proposal.non_executable_reason).toBe("no_bound_capability");
    // github/cloudflare are bound, but the Work names "hr": nothing is borrowed.
    expect(body.proposal.capabilities).toEqual([]);
    expect(body.proposal.prepare_body).toBeNull();
    expect(body.proposal.governance.approval).toBe("not_executable");
  });

  it("marks write-class proposals as requires_approval", async () => {
    const db = createDb({
      integrations: managedIntegrations,
      connectedConnectors: permit,
      entities: [
        {
          id: "ent_work_fix",
          tenant_id: "tenant-cz",
          entity_type: "work",
          name: "Fix the thing",
          status: "open",
          data: JSON.stringify({
            proposed_action: {
              kind: "repo.write",
              target: "spineworkspace-live",
              capabilities: ["repo.read", "action.execute"],
            },
          }),
        },
      ],
    });
    const res = await routeTwinProposalRequest(
      proposeRequest({ work_id: "ent_work_fix" }),
      { DB: db },
      actor
    );
    const body = (await res!.json()) as { proposal: { governance: { approval: string } } };
    expect(body.proposal.governance.approval).toBe("requires_approval");
  });
});
