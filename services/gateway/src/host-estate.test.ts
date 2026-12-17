import { describe, expect, it } from "vitest";

import { handleHostReport, routeIntegrationRequest } from "./integrations";
import { validateHostEstateReport } from "@spineworkspace/types";

// ── In-memory D1 stub ────────────────────────────────────────────────────────
// Tracks host_estate_reports rows with real ON CONFLICT DO NOTHING semantics
// so replay behavior is exercised, plus the tables the projection chain writes.

interface Row {
  [key: string]: unknown;
}

function createDb() {
  const reports: Row[] = [];
  const integrations: Row[] = [];
  const fabricObjects: Row[] = [];
  const audit: Row[] = [];

  const stmt = (sql: string, binds: unknown[]) => ({
    run: async () => {
      if (sql.includes("INSERT INTO host_estate_reports")) {
        const [id, tenant_id, host, report_id, schema_version, reported_at, received_at, attestation, reported_by, summary_json, evidence_json] = binds as string[];
        const dup = reports.some(
          (r) => r.tenant_id === tenant_id && r.host === host && r.report_id === report_id
        );
        if (dup) return { success: true, meta: { changes: 0 } };
        reports.push({ id, tenant_id, host, report_id, schema_version, reported_at, received_at, attestation, reported_by, summary_json, evidence_json });
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes("UPDATE host_estate_reports")) {
        const [evidence_json, tenant_id, host, report_id] = binds as string[];
        const row = reports.find((r) => r.tenant_id === tenant_id && r.host === host && r.report_id === report_id);
        if (row) row.evidence_json = evidence_json;
        return { success: true, meta: { changes: row ? 1 : 0 } };
      }
      if (sql.includes("INSERT INTO tenant_integrations")) {
        const [id, tenant_id, provider_config_key, nango_connection_id, status, created_by, metadata, created_at, updated_at] = binds as string[];
        integrations.push({ id, tenant_id, provider_config_key, nango_connection_id, status, created_by, metadata, created_at, updated_at });
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes("UPDATE tenant_integrations")) {
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes("INSERT INTO tenant_fabric_objects")) {
        const [id, tenant_id, object_type, object_key, name, status, bindings, metadata, first_seen_at, last_seen_at] = binds as string[];
        fabricObjects.push({ id, tenant_id, object_type, object_key, name, status, bindings, metadata, first_seen_at, last_seen_at });
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes("UPDATE tenant_fabric_objects")) {
        return { success: true, meta: { changes: 1 } };
      }
      if (sql.includes("INSERT INTO audit_logs")) {
        const [id, tenant_id, user_id, action, resource, detail] = binds as string[];
        audit.push({ id, tenant_id, user_id, action, resource, detail });
        return { success: true, meta: { changes: 1 } };
      }
      return { success: true, meta: { changes: 1 } };
    },
    first: async () => {
      if (sql.includes("FROM tenant_integrations")) {
        const [tenant_id, provider] = binds as string[];
        return integrations.find((i) => i.tenant_id === tenant_id && i.provider_config_key === provider) || null;
      }
      if (sql.includes("FROM tenant_fabric_objects")) {
        const [tenant_id, object_key] = binds as string[];
        return fabricObjects.find((o) => o.tenant_id === tenant_id && o.object_key === object_key) || null;
      }
      return null;
    },
    all: async () => {
      if (sql.includes("FROM host_estate_reports")) {
        const [tenant_id] = binds as string[];
        return { results: reports.filter((r) => r.tenant_id === tenant_id).reverse() };
      }
      return { results: [] };
    },
  });

  return {
    reports,
    integrations,
    fabricObjects,
    audit,
    prepare: (sql: string) => ({
      bind: (...binds: unknown[]) => stmt(sql, binds),
      run: async () => ({ success: true, meta: { changes: 0 } }),
      first: async () => null,
      all: async () => ({ results: [] }),
    }),
  };
}

// ── Fixtures ─────────────────────────────────────────────────────────────────

const HOST_ACTOR = {
  userId: "host-key-sub",
  tenantId: "tenant-cz",
  role: "host",
  permissions: [] as string[],
  hostAdapter: "devin",
};

const OPERATOR = {
  userId: "user-founder",
  tenantId: "tenant-cz",
  role: "owner",
  permissions: [] as string[],
};

function envelope(overrides: Record<string, unknown> = {}) {
  return {
    schema_version: "host-estate-report/1",
    report_id: `hr_devin_${Math.random().toString(36).slice(2, 10)}aaaaaaaa`,
    host: "devin",
    reported_at: new Date().toISOString(),
    summary: { connectors: 1, mcp_servers: 0, objects: 1 },
    evidence: { payload_sha256: "a".repeat(32), generator: "test" },
    ...overrides,
  };
}

function reportBody(env: Record<string, unknown> = {}, overrides: Record<string, unknown> = {}) {
  return {
    report: env,
    origin: "host_composed",
    connectors: [{ provider: "github", id: "github", status: "connected" }],
    objects: [{ object_type: "skill", object_key: "skill:test-skill", name: "test-skill" }],
    ...overrides,
  };
}

function post(body: unknown) {
  return new Request("https://gateway/api/v1/integrations/host-report", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ── Envelope unit contract ───────────────────────────────────────────────────

describe("validateHostEstateReport", () => {
  it("rejects a missing envelope", () => {
    const v = validateHostEstateReport(undefined, { hostAdapter: "devin", isHostActor: true });
    expect(v).toEqual({ ok: false, reason: "envelope_required" });
  });

  it("rejects a wrong schema_version", () => {
    const v = validateHostEstateReport(
      { ...envelope(), schema_version: "host-estate-report/0" },
      { hostAdapter: "devin", isHostActor: true }
    );
    expect(v).toEqual({ ok: false, reason: "unsupported_schema_version" });
  });

  it("rejects an invalid report_id", () => {
    const v = validateHostEstateReport(
      { ...envelope(), report_id: "!!" },
      { hostAdapter: "devin", isHostActor: true }
    );
    expect(v).toEqual({ ok: false, reason: "invalid_report_id" });
  });

  it("rejects a stale report from a host principal", () => {
    const v = validateHostEstateReport(
      { ...envelope(), reported_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() },
      { hostAdapter: "devin", isHostActor: true }
    );
    expect(v).toEqual({ ok: false, reason: "report_expired" });
  });

  it("rejects a future-dated report", () => {
    const v = validateHostEstateReport(
      { ...envelope(), reported_at: new Date(Date.now() + 60 * 60 * 1000).toISOString() },
      { hostAdapter: "devin", isHostActor: true }
    );
    expect(v).toEqual({ ok: false, reason: "report_not_yet_valid" });
  });

  it("rejects a host credential reporting a different host", () => {
    const v = validateHostEstateReport(
      { ...envelope(), host: "cursor" },
      { hostAdapter: "devin", isHostActor: true }
    );
    expect(v).toEqual({ ok: false, reason: "host_identity_mismatch" });
  });

  it("rejects an unbound host credential", () => {
    const v = validateHostEstateReport(envelope(), { isHostActor: true });
    expect(v).toEqual({ ok: false, reason: "unbound_host_credential" });
  });

  it("accepts a principal-attested report", () => {
    const v = validateHostEstateReport(envelope(), { hostAdapter: "devin", isHostActor: true });
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.report.attestation).toBe("principal");
  });

  it("accepts an operator import up to 7 days old", () => {
    const v = validateHostEstateReport(
      { ...envelope(), reported_at: new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString() },
      { isHostActor: false }
    );
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.report.attestation).toBe("operator");
  });
});

// ── Route-level contract ─────────────────────────────────────────────────────

describe("handleHostReport — verified estate path", () => {
  it("rejects a host-class caller with no envelope", async () => {
    const db = createDb();
    const res = await handleHostReport({ DB: db } as any, HOST_ACTOR, post({ host: "devin", connectors: [{ provider: "github" }] }));
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe("envelope_required");
  });

  it("rejects host identity mismatch (signed claim ≠ claimed host)", async () => {
    const db = createDb();
    const res = await handleHostReport({ DB: db } as any, HOST_ACTOR, post(reportBody(envelope({ host: "cursor" }))));
    expect(res.status).toBe(403);
    expect((await res.json() as any).error).toBe("host_identity_mismatch");
    expect(db.reports).toHaveLength(0);
    expect(db.integrations).toHaveLength(0);
  });

  it("rejects an unbound host credential", async () => {
    const db = createDb();
    const unbound = { ...HOST_ACTOR, hostAdapter: undefined };
    const res = await handleHostReport({ DB: db } as any, unbound, post(reportBody(envelope())));
    expect(res.status).toBe(403);
    expect((await res.json() as any).error).toBe("unbound_host_credential");
  });

  it("accepts a verified self-report and persists the receipt", async () => {
    const db = createDb();
    const env = envelope();
    const res = await handleHostReport({ DB: db } as any, HOST_ACTOR, post(reportBody(env)));
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.report_id).toBe(env.report_id);

    expect(db.reports).toHaveLength(1);
    const row = db.reports[0];
    expect(row.host).toBe("devin");
    expect(row.tenant_id).toBe("tenant-cz");
    expect(row.attestation).toBe("principal");
    const evidence = JSON.parse(String(row.evidence_json));
    expect(evidence.stage).toBe("projected");
    expect(db.integrations.some((i) => i.provider_config_key === "github")).toBe(true);
    expect(db.fabricObjects.some((o) => o.object_key === "skill:test-skill")).toBe(true);
  });

  it("answers a replayed report_id as a duplicate without re-projecting", async () => {
    const db = createDb();
    const env = envelope({ report_id: "hr_devin_fixedreport01" });
    const first = await handleHostReport({ DB: db } as any, HOST_ACTOR, post(reportBody(env)));
    expect(first.status).toBe(200);

    const replay = await handleHostReport({ DB: db } as any, HOST_ACTOR, post(reportBody(env)));
    expect(replay.status).toBe(200);
    const body = (await replay.json()) as any;
    expect(body.duplicate).toBe(true);
    expect(db.reports).toHaveLength(1);
    expect(db.integrations).toHaveLength(1);
  });

  it("rejects an expired self-report", async () => {
    const db = createDb();
    const res = await handleHostReport(
      { DB: db } as any,
      HOST_ACTOR,
      post(reportBody(envelope({ reported_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() })))
    );
    expect(res.status).toBe(400);
    expect((await res.json() as any).error).toBe("report_expired");
  });

  it("persists operator imports with operator attestation", async () => {
    const db = createDb();
    const res = await handleHostReport(
      { DB: db } as any,
      OPERATOR,
      post(reportBody(envelope({ reported_at: new Date(Date.now() - 60 * 60 * 1000).toISOString() })))
    );
    expect(res.status).toBe(200);
    expect(db.reports[0].attestation).toBe("operator");
  });

  it("keeps the legacy operator path working without an envelope", async () => {
    const db = createDb();
    const res = await handleHostReport(
      { DB: db } as any,
      OPERATOR,
      post({ host: "devin", connectors: [{ provider: "github", status: "connected" }] })
    );
    expect(res.status).toBe(200);
    expect(db.integrations).toHaveLength(1);
    expect(db.reports).toHaveLength(0);
  });
});

describe("GET /host-estate — persisted truth only", () => {
  const env = { DB: null as any };
  let db: ReturnType<typeof createDb>;

  function get() {
    return routeIntegrationRequest(
      new Request("https://gateway/api/v1/integrations/host-estate", { method: "GET" }),
      env as any,
      OPERATOR
    );
  }

  it.each([true, false])("returns numeric summary counts for current and legacy OAuth receipts (legacy=%s)", async (legacy) => {
    db = createDb(); env.DB = db;
    const summary = {mcp_servers: 1, capabilities: 1, ...(legacy ? {connected_via: "oauth_exchange"} : {})};
    db.reports.push({tenant_id: OPERATOR.tenantId, host: "openai-chatgpt", report_id: "oauth-receipt", attestation: "oauth_exchange", summary_json: JSON.stringify(summary)});
    const body = await (await get()).json() as {hosts: Array<{id: string; summary: Record<string, unknown>; attestation?: string}>};
    const host = body.hosts.find(host => host.id === "openai-chatgpt")!;
    expect(host.summary).toEqual({mcp_servers: 1, capabilities: 1});
    expect(host.attestation).toBe("oauth_exchange");
    expect(JSON.parse(String(db.reports[0].summary_json))).toEqual(summary);
  });

  it("does not normalize arbitrary metadata or hide malformed count values", async () => {
    db = createDb(); env.DB = db;
    db.reports.push({tenant_id: OPERATOR.tenantId, host: "openai-chatgpt", attestation: "oauth_exchange", summary_json: JSON.stringify({mcp_servers: -1, connected_via: "unverified"})});
    const body = await (await get()).json() as {hosts: Array<{id: string; summary: Record<string, unknown>}>};
    expect(body.hosts.find(host => host.id === "openai-chatgpt")!.summary).toEqual({mcp_servers: -1, connected_via: "unverified"});
  });

  it("reports adapters that self-reported and never synthesizes absence", async () => {
    db = createDb();
    env.DB = db;
    await handleHostReport(env as any, HOST_ACTOR, post(reportBody(envelope())));

    const res = await get();
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    const devin = body.hosts.find((h: any) => h.id === "devin");
    expect(devin.state).toBe("reported");
    expect(devin.attestation).toBe("principal");
    expect(devin.summary.connectors).toBe(1);
    // Known adapters that never reported stay honest — never "discovered".
    const cursor = body.hosts.find((h: any) => h.id === "cursor");
    expect(cursor.state).toBe("not_reported");
  });

  it("scopes reports to the caller's tenant", async () => {
    db = createDb();
    env.DB = db;
    await handleHostReport(env as any, HOST_ACTOR, post(reportBody(envelope())));
    const otherTenant = await routeIntegrationRequest(
      new Request("https://gateway/api/v1/integrations/host-estate", { method: "GET" }),
      env as any,
      { ...OPERATOR, tenantId: "tenant-other" }
    );
    const body = (await otherTenant.json()) as any;
    expect(body.hosts.every((h: any) => h.state === "not_reported")).toBe(true);
  });
});
