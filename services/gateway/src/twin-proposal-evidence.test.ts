import { describe, expect, it, vi } from "vitest";
import {
  contextFromBundle,
  deriveEvidenceAction,
  emptyTwinWorkContext,
  routeTwinProposalRequest,
} from "./twin-proposal";

const TENANT = "tenant-u3kp0tvmnupr6l9jp2zphwxzorbg";
const WORK_ID = "work-347f848e-abdd-42ea-a9f1-2241221d1d50";
const actor = { tenantId: TENANT, userId: "U3KP0tvmnuPR6L9jP2zPhWXzorBG", role: "owner" };

type Row = Record<string, unknown>;

function createDb(options: { integrations?: Row[]; connectedConnectors?: string[]; work: Row; sourceLinks?: Row[] }) {
  return {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => ({
        all: vi.fn(async () => {
          if (sql.includes("FROM tenant_integrations")) return { results: options.integrations || [] };
          if (sql.includes("FROM source_links")) {
            return { results: binds[0] === TENANT && binds[1] === WORK_ID ? options.sourceLinks || [] : [] };
          }
          return { results: [] };
        }),
        first: vi.fn(async () => {
          if (sql.includes("FROM tenant_spine_config")) {
            return { connected_connectors: JSON.stringify(options.connectedConnectors || []), schema_version: "v9", updated_at: "2026-10-09T00:00:00Z" };
          }
          if (sql.includes("FROM spine_entities")) {
            return binds[0] === TENANT && (binds[1] === options.work.id || binds[2] === options.work.id) ? options.work : null;
          }
          return null;
        }),
      }),
    })),
  } as unknown as D1Database;
}

/** Shape of the manual Work POST /api/v1/work writes for a new tenant. */
const manualWork = {
  id: WORK_ID,
  tenant_id: TENANT,
  entity_type: "work",
  name: "Renewal review for Acme",
  status: "active",
  data: JSON.stringify({
    objective: "Confirm Acme renewal risk before the QBR",
    owner_user_id: actor.userId,
    workspaceId: "ws-tenant-u3kp",
    source: "manual",
  }),
};

const noteLink = {
  source_link_id: `src-${WORK_ID}-note`,
  source_type: "manual_note",
  source_ref: `manual://${TENANT}/${WORK_ID}/note`,
  preview_text: "Champion left Acme last month; usage down 30%.",
  display_label: "Renewal review for Acme — note",
};

/** Trimmed ActiveContextBundle as returned by context-fetch for a Work selection. */
const bundle = {
  contextId: "ctx-7f1c",
  tenantId: TENANT,
  evidence: {
    items: [
      { evidenceId: "ev-usage-1", sourceRef: "github://acme/app/issues/42", observedAt: "2026-10-08T10:00:00Z", freshness: "recent", authority: "system_of_record", summary: "Open P1 bug blocking Acme rollout", redacted: false },
      { evidenceId: "ev-secret", sourceRef: "crm://x", observedAt: "2026-10-08T10:00:00Z", freshness: "recent", authority: "system_of_record", redacted: true },
    ],
    aiOutputs: [],
  },
  entityContext: {
    resolvedRelatedEntities: [{ canonicalId: "acct_acme", canonicalType: "account" }],
    evidence: [],
  },
  businessContext: {
    kpis: [{ dimension: "net_revenue_retention", label: "NRR", currentValue: 92, targetValue: 105, unit: "%" }],
    chainComplete: false,
    source: "projection_engine",
  },
  capabilities: [
    { capabilityId: "repo.read", allowed: true, reason: "granted", requiresApproval: false },
    { capabilityId: "action.execute", allowed: false, reason: "role", requiresApproval: true },
  ],
};

const githubIntegration = [
  { provider_config_key: "github", nango_connection_id: "managed:github:acme", status: "active", metadata: JSON.stringify({ host: "devin" }) },
];

function propose(env: Parameters<typeof routeTwinProposalRequest>[1]) {
  return routeTwinProposalRequest(
    new Request("https://gw/api/v1/twin/propose", { method: "POST", body: JSON.stringify({ work_id: WORK_ID }) }),
    env,
    actor
  );
}

describe("contextFromBundle", () => {
  it("normalizes evidence, entities, KPIs and capabilities and drops redacted evidence", () => {
    const ctx = contextFromBundle(bundle);
    expect(ctx.sources).toEqual(["context_fetch"]);
    expect(ctx.contextId).toBe("ctx-7f1c");
    expect(ctx.evidence.map((e) => e.id)).toEqual(["ev-usage-1"]);
    expect(ctx.entities).toEqual([{ id: "acct_acme", type: "account" }]);
    expect(ctx.kpis[0]).toMatchObject({ id: "net_revenue_retention", label: "NRR", currentValue: 92, targetValue: 105 });
    expect(ctx.capabilities.find((c) => c.capabilityId === "action.execute")?.allowed).toBe(false);
  });

  it("returns an empty context for a malformed bundle", () => {
    expect(contextFromBundle(null)).toEqual(emptyTwinWorkContext());
  });
});

describe("deriveEvidenceAction", () => {
  it("chooses the Work's providers' read capabilities and never a capability context-fetch denied", () => {
    const ctx = contextFromBundle(bundle);
    const action = deriveEvidenceAction(
      { id: WORK_ID, name: "Renewal review", data: { providers: ["github"] } },
      ctx,
      [
        { capabilityId: "repo.read", providerConfigKey: "github" },
        { capabilityId: "action.execute", providerConfigKey: "github" },
        { capabilityId: "infrastructure.inspect", providerConfigKey: "cloudflare-api" },
      ]
    );
    expect(action.kind).toBe("work.signal.verify"); // NRR below target
    expect(action.capabilities).toEqual(["repo.read"]);
    expect(action.params).toMatchObject({ work_id: WORK_ID, evidence_ids: ["ev-usage-1"], kpi_ids: ["net_revenue_retention"], context_id: "ctx-7f1c" });
  });

  it("falls back only to read-class bound capabilities when the Work names no provider", () => {
    const action = deriveEvidenceAction({ id: WORK_ID, data: {} }, emptyTwinWorkContext(), [
      { capabilityId: "repo.write", providerConfigKey: "github" },
      { capabilityId: "repo.read", providerConfigKey: "github" },
    ]);
    expect(action.kind).toBe("work.context.verify");
    expect(action.capabilities).toEqual(["repo.read"]);
  });
});

describe("Twin proposal from assembled evidence", () => {
  it("new tenant, nothing bound: explicit non-executable proposal grounded in the Work's evidence", async () => {
    const assembleWorkContext = vi.fn(async () => bundle);
    const res = await propose({ DB: createDb({ work: manualWork, sourceLinks: [noteLink] }), assembleWorkContext });
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as { reason: string; proposal: Record<string, any> };
    expect(assembleWorkContext).toHaveBeenCalledWith(WORK_ID);
    expect(body.reason).toBe("no_bound_capability");
    expect(body.proposal.executable).toBe(false);
    expect(body.proposal.governance.approval).toBe("not_executable");
    expect(body.proposal.prepare_body).toBeNull();
    expect(body.proposal.next_actions).toEqual(["connect_capability"]);
    expect(body.proposal.evidence_basis.sources).toEqual(["context_fetch", "spine_edge"]);
    expect(body.proposal.evidence_basis.evidence_ids).toEqual(["ev-usage-1", `src-${WORK_ID}-note`]);
    expect(body.proposal.rationale).toContain("Champion left Acme");
    expect(body.proposal.rationale).toContain("NRR 92/105");
  });

  it("degrades to Spine edge evidence when context assembly fails", async () => {
    const res = await propose({
      DB: createDb({ work: manualWork, sourceLinks: [noteLink] }),
      assembleWorkContext: async () => { throw new Error("context-fetch down"); },
    });
    const body = (await res!.json()) as { proposal: Record<string, any> };
    expect(body.proposal.evidence_basis.sources).toEqual(["spine_edge"]);
    expect(body.proposal.evidence_basis.evidence_ids).toEqual([`src-${WORK_ID}-note`]);
  });

  it("bound capability: executable proposal goes through approval/prepare seam", async () => {
    const work = { ...manualWork, data: JSON.stringify({ ...JSON.parse(manualWork.data), providers: ["github"] }) };
    const res = await propose({
      DB: createDb({ work, sourceLinks: [noteLink], integrations: githubIntegration, connectedConnectors: ["github", "devin"] }),
      assembleWorkContext: async () => bundle,
    });
    const body = (await res!.json()) as { proposal: Record<string, any> };
    expect(body.proposal.executable).toBe(true);
    expect(body.proposal.capabilities.length).toBeGreaterThan(0);
    expect(body.proposal.capabilities).not.toContain("action.execute");
    expect(["auto_read", "requires_approval"]).toContain(body.proposal.governance.approval);
    expect(body.proposal.prepare_body).toMatchObject({ work: { id: WORK_ID }, action: { kind: "work.signal.verify" } });
  });
});


describe("deployment-named Work remains evidence-grounded", () => {
  const work = {
    ...manualWork,
    name: "Production deployment renewal review",
    data: JSON.stringify({ ...JSON.parse(manualWork.data), providers: ["github"] }),
  };

  it("uses the breached KPI and actual connected read route instead of title keywords", async () => {
    const res = await propose({
      DB: createDb({ work, sourceLinks: [noteLink], integrations: githubIntegration, connectedConnectors: ["github", "devin"] }),
      assembleWorkContext: async () => bundle,
    });
    const body = await res!.json() as { proposal: Record<string, any> };
    expect(body.proposal.action.kind).toBe("work.signal.verify");
    expect(body.proposal.action.capabilities).toEqual(["repo.read", "repo.pr.read"]);
    expect(body.proposal.action.params).toMatchObject({ evidence_ids: ["ev-usage-1", `src-${WORK_ID}-note`], kpi_ids: ["net_revenue_retention"], context_id: "ctx-7f1c" });
    expect(body.proposal.executable).toBe(true);
  });

  it("does not manufacture deployment capabilities for an unconnected organization", async () => {
    const res = await propose({ DB: createDb({ work, sourceLinks: [noteLink] }), assembleWorkContext: async () => bundle });
    const body = await res!.json() as { proposal: Record<string, any> };
    expect(body.proposal.action.capabilities).toEqual([]);
    expect(body.proposal.executable).toBe(false);
    expect(body.proposal.prepare_body).toBeNull();
    expect(body.proposal.next_actions).toEqual(["connect_capability"]);
  });
});
