import { describe, expect, it, vi, beforeEach } from "vitest";
import { routeHostExecutionRequest } from "./host-execution";

// The canonical writer is the governed Neon path — mocked here so tests can
// assert which records reached canonical commit vs the D1 edge copies.
const canonicalWrites = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("./spine-postgres", () => ({
  createCanonicalSpineWriter: (hyperdrive: unknown) => {
    if (!hyperdrive) return null;
    return async (write: Record<string, unknown>) => {
      canonicalWrites.push(write);
      return { id: "uuid-mock", canonicalId: write.canonicalId, version: 1, deduplicated: false };
    };
  },
}));

const hyperdrive = { connectionString: "postgres://hyperdrive.local/db" };

const actor = { tenantId: "tenant-cz", userId: "user-founder", role: "owner" };
const outcomeActor = { tenantId: "tenant-cz", userId: "host-principal", role: "host", hostAdapter: "devin" };

interface Row {
  [key: string]: unknown;
}

interface DbOptions {
  /** tenant_integrations rows (provider_config_key, nango_connection_id, status, metadata) */
  integrations?: Row[];
  /** tenant_spine_config.connected_connectors permit */
  connectedConnectors?: string[];
  /** seeded handoff_packages */
  packages?: Row[];
  /** seeded outcome idempotency keys */
  outcomeKeys?: string[];
  /** Stored outcomes for replay verification regression tests. */
  outcomes?: Row[];
  /** seeded spine_entities */
  entities?: Row[];
  stateLog?: Row[];
}

/**
 * Minimal D1 stub — dispatches on SQL fragments and the bound
 * provider_config_key for the per-provider metadata lookups the host
 * execution resolver performs.
 */
function createDb(options: DbOptions = {}) {
  const packages = [...(options.packages || [])];
  const outcomeKeys = new Set(options.outcomeKeys || []);
  const stateLog = [...(options.stateLog || [])];
  const entities = [...(options.entities || [])];
  const inserted: { table: string; binds: unknown[] }[] = [];
  let lastChanges = 0;

  const stmt = (sql: string, binds: unknown[]) => ({
    all: vi.fn(async () => {
      if (sql.includes("FROM tenant_integrations")) {
        return { results: options.integrations || [] };
      }
      if (sql.includes("FROM handoff_packages") && sql.includes("state IN")) {
        return { results: packages.filter((p) => ["APPROVED", "EXECUTING", "AWAITING_OUTCOME"].includes(String(p.state))) };
      }
      if (sql.includes("FROM handoff_state_log")) {
        return { results: stateLog.filter((l) => l.package_id === binds[0]) };
      }
      if (sql.includes("FROM outcome_events") && !sql.includes("idempotency")) {
        return { results: [] };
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
      if (sql.includes("SELECT metadata FROM tenant_integrations")) {
        const key = binds[1];
        return options.integrations?.find((i) => i.provider_config_key === key) || null;
      }
      if (sql.includes("SELECT status FROM tenant_integrations")) {
        const key = binds[1];
        return options.integrations?.find((i) => i.provider_config_key === key) || null;
      }
      if (sql.includes("FROM handoff_state_log")) {
        return stateLog.filter(row => row.package_id === binds[0] && row.to_state === "EXECUTING").at(-1) ?? null;
      }
      if (sql.includes("FROM handoff_packages")) {
        const id = sql.includes("tenant_id = ?") ? binds[0] : binds[0];
        const pkg = packages.find((p) => p.package_id === id);
        if (!pkg) return null;
        if (sql.includes("tenant_id = ?") && pkg.tenant_id !== binds[1]) return null;
        return pkg;
      }
      if (sql.includes("FROM outcome_events") && sql.includes("idempotency_key")) {
        return options.outcomes?.find((row) => row.idempotency_key === binds[0]) ?? (outcomeKeys.has(String(binds[0])) ? { id: "dup" } : null);
      }
      if (sql.includes("SELECT id FROM spine_entities WHERE id = ?")) {
        return entities.find((e) => e.id === binds[0]) || null;
      }
      // Verifier read-back: entity-agnostic (source_id = ? OR id = ?)
      if (sql.includes("FROM spine_entities") && sql.includes("(source_id = ? OR id = ?)")) {
        return (
          entities.find(
            (e) => e.tenant_id === binds[0] && (e.source_id === binds[1] || e.id === binds[2])
          ) || null
        );
      }
      if (sql.includes("FROM spine_entities")) {
        return (
          entities.find(
            (e) =>
              e.tenant_id === binds[0] &&
              e.entity_type === "work" &&
              (e.id === binds[1] || e.source_id === binds[2])
          ) || null
        );
      }
      return null;
    }),
    run: vi.fn(async () => {
      if (sql.includes("UPDATE handoff_packages")) {
        const row = packages.find(pkg => pkg.package_id === binds[2] && pkg.tenant_id === binds[3] && pkg.state === binds[4]);
        lastChanges = row ? 1 : 0;
        if (row) { row.state = binds[0]; row.updated_at = binds[1]; }
        return { success: true, meta: { changes: lastChanges } };
      }
      if (sql.includes("INSERT INTO handoff_packages")) {
        // real binds: package_id, proposal_id, tenant_id, adapter_target,
        // payload_json, state, idempotency_key, created_at, updated_at, expires_at
        // ('customer_zero' tenant_class is a SQL literal)
        packages.push({
          package_id: binds[0],
          tenant_id: binds[2],
          adapter_target: binds[3],
          payload_json: binds[4],
          state: binds[5],
        });
      }
      if (sql.includes("INSERT INTO handoff_state_log")) {
        if (sql.includes("WHERE changes() = 1") && lastChanges !== 1) return { success: true, meta: { changes: 0 } };
        stateLog.push({
          package_id: binds[1],
          from_state: binds[2],
          to_state: binds[3],
          actor: binds[4],
          reason: binds[5],
        });
      }
      if (sql.includes("INSERT INTO outcome_events")) {
        outcomeKeys.add(String(binds[5]));
      }
      if (sql.includes("INSERT INTO spine_entities")) {
        // real binds: id, tenant_id, name, source_id, status, data,
        // created_at, updated_at ('execution_evidence'/'execution' are literals)
        entities.push({
          id: binds[0],
          tenant_id: binds[1],
          entity_type: "execution_evidence",
          name: binds[2],
          source: "execution",
          source_id: binds[3],
          status: binds[4],
          data: binds[5],
        });
      }
      if (sql.includes("UPDATE spine_entities")) {
        const entity = entities.find((e) => e.id === binds[3]);
        if (entity) {
          entity.status = binds[0];
          entity.data = binds[1];
        }
      }
      inserted.push({ table: sql.slice(0, 60), binds });
      lastChanges = 1;
      return { success: true, meta: { changes: 1 } };
    }),
  });

  return {
    prepare: vi.fn((sql: string) => ({ bind: (...b: unknown[]) => stmt(sql, b) })),
    batch: vi.fn(async (stmts: { run?: () => unknown }[]) => {
      const results = [];
      for (const statement of stmts) results.push(await statement.run?.());
      return results;
    }),
    _packages: packages,
    _stateLog: stateLog,
    _entities: entities,
    _inserted: inserted,
  } as unknown as D1Database & {
    _packages: Row[];
    _stateLog: Row[];
    _entities: Row[];
    _inserted: { table: string; binds: unknown[] }[];
  };
}

/** Managed-route fixture set matching the live Customer Zero estate. */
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
  {
    provider_config_key: "devin",
    nango_connection_id: "managed:devin:self",
    status: "active",
    metadata: JSON.stringify({ host: "devin" }),
  },
];

const connectedPermit = ["github", "cloudflare-api", "neon", "descope", "devin"];

function prepareRequest(body: unknown): Request {
  return new Request("https://gw/api/v1/handoff/prepare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("Host execution route", () => {
  beforeEach(() => {
    canonicalWrites.length = 0;
  });

  it("auto-approves read-class capabilities resolved through a single managed host", async () => {
    const db = createDb({ integrations: managedIntegrations, connectedConnectors: connectedPermit });
    const res = await routeHostExecutionRequest(
      prepareRequest({
        capabilities: ["repo.read", "infrastructure.inspect"],
        action: { kind: "deployment.drift.verify", target: "repo production" },
      }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(201);
    const body = (await res!.json()) as Record<string, unknown>;
    expect(body.state).toBe("APPROVED");
    expect(body.approval_mode).toBe("auto_read");
    expect(body.adapter_target).toBe("host:devin");
    const routes = body.resolved_routes as { provider: string; adapter: string }[];
    expect(routes.map((r) => r.provider).sort()).toEqual(["cloudflare-api", "github"]);
    expect(routes.every((r) => r.adapter === "managed")).toBe(true);
  });

  it("keeps write-class capabilities PROPOSED pending human approval", async () => {
    const db = createDb({ integrations: managedIntegrations, connectedConnectors: connectedPermit });
    const res = await routeHostExecutionRequest(
      prepareRequest({
        capabilities: ["action.execute"],
        action: { kind: "repo.write", target: "x" },
      }),
      { DB: db },
      actor
    );
    const body = (await res!.json()) as Record<string, unknown>;
    expect(res?.status).toBe(201);
    expect(body.state).toBe("PROPOSED");
    expect(body.approval_mode).toBe("requires_approval");
  });

  it("rejects capabilities outside the deployed surface", async () => {
    // "repo.delete" is not a deployed capability at all — the canonical fabric
    // answers unavailable, distinctly from deployed-but-unconnected
    // (activation_required → capability_not_activated).
    const db = createDb({ integrations: managedIntegrations, connectedConnectors: connectedPermit });
    const res = await routeHostExecutionRequest(
      prepareRequest({
        capabilities: ["repo.delete"],
        action: { kind: "repo.write", target: "x" },
      }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(409);
    expect(((await res!.json()) as { error: string }).error).toBe("capability_unavailable");
  });

  it("rejects when no host executor is recorded on the managed row", async () => {
    const db = createDb({
      integrations: [
        {
          provider_config_key: "github",
          nango_connection_id: "managed:github:NirmalPrinceJ",
          status: "active",
          metadata: JSON.stringify({}),
        },
      ],
      connectedConnectors: ["github"],
    });
    const res = await routeHostExecutionRequest(
      prepareRequest({
        capabilities: ["repo.read"],
        action: { kind: "k", target: "t" },
      }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(409);
    expect(((await res!.json()) as { error: string }).error).toBe("host_executor_unknown");
  });

  it("rejects when the resolved host is not itself a connected managed row", async () => {
    const db = createDb({
      integrations: [
        {
          provider_config_key: "github",
          nango_connection_id: "managed:github:NirmalPrinceJ",
          status: "active",
          metadata: JSON.stringify({ host: "ghost-host" }),
        },
      ],
      connectedConnectors: ["github"],
    });
    const res = await routeHostExecutionRequest(
      prepareRequest({
        capabilities: ["repo.read"],
        action: { kind: "k", target: "t" },
      }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(409);
    expect(((await res!.json()) as { error: string }).error).toBe("host_executor_not_connected");
  });

  it("binds the named Work entity's real context into the package", async () => {
    const db = createDb({
      integrations: managedIntegrations,
      connectedConnectors: connectedPermit,
      entities: [
        {
          id: "ent_work_cz_production_health",
          tenant_id: "tenant-cz",
          entity_type: "work",
          name: "Production Deployment Health",
          status: "in_progress",
          data: JSON.stringify({ finding: "Verification required", providers: ["github", "cloudflare-api"] }),
        },
      ],
    });
    const res = await routeHostExecutionRequest(
      prepareRequest({
        capabilities: ["repo.read"],
        action: { kind: "deployment.drift.verify", target: "prod" },
        work: { id: "ent_work_cz_production_health" },
      }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(201);
    const payload = JSON.parse(
      String((db as unknown as { _packages: Row[] })._packages[0].payload_json)
    );
    expect(payload.work.id).toBe("ent_work_cz_production_health");
    expect(payload.work.title).toBe("Production Deployment Health");
    expect(payload.work.context.finding).toBe("Verification required");
  });

  it("rejects prepare when the named Work entity does not exist", async () => {
    const db = createDb({ integrations: managedIntegrations, connectedConnectors: connectedPermit });
    const res = await routeHostExecutionRequest(
      prepareRequest({
        capabilities: ["repo.read"],
        action: { kind: "k", target: "t" },
        work: { id: "ent_work_missing" },
      }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(404);
    expect(((await res!.json()) as { error: string }).error).toBe("work_not_found");
  });

  function createClaimedDb(options: DbOptions) {
    return createDb({ ...options,
      integrations: [{ provider_config_key: "devin", status: "active" }],
      stateLog: (options.packages || []).map(pkg => ({
        package_id: pkg.package_id, to_state: "EXECUTING", actor: "host:host-principal",
        occurred_at: "2026-09-29T10:01:00.000Z",
      })),
    });
  }

  const executingPackage = {
    package_id: "0300b68d-9c54-4514-993d-5c13a29f99db",
    tenant_id: "tenant-cz",
    adapter_target: "host:devin",
    state: "EXECUTING",
    payload_json: JSON.stringify({
      action: { kind: "deployment.drift.verify", target: "prod" },
      work: { id: "ent_work_cz_production_health" },
      resolved_routes: [
        { capabilityId: "repo.read", provider: "github" },
        { capabilityId: "infrastructure.inspect", provider: "cloudflare-api" },
      ],
    }),
  };

  const workEntity = {
    id: "ent_work_cz_production_health",
    tenant_id: "tenant-cz",
    entity_type: "work",
    name: "Production Deployment Health",
    status: "in_progress",
    data: JSON.stringify({ finding: "Verification required" }),
  };

  function outcomeRequest(body: unknown): Request {
    return new Request("https://gw/api/v1/handoff/outcome", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("reconciles outcome into canonical Spine + edge serving copies", async () => {
    const db = createClaimedDb({
      packages: [{ ...executingPackage }],
      entities: [{ ...workEntity }],
    });
    const res = await routeHostExecutionRequest(
      outcomeRequest({
        handoff_id: executingPackage.package_id,
        status: "partial",
        source: "devin",
        idempotency_key: "outcome-x1",
        evidence: [{ kind: "drift.verdict", details: { matches_main: false } }],
        reconciliation: {
          finding: "Production deployment is unhealthy and not aligned with canonical main.",
          work_status: "attention_required",
        },
      }),
      { DB: db, HYPERDRIVE: hyperdrive },
      outcomeActor
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as { package_state: string; evidence_entity: string };
    expect(body.package_state).toBe("AWAITING_OUTCOME");
    expect(body.evidence_entity).toMatch(/^ent_ev_/);

    // CANONICAL — both entities committed to the Neon write contract,
    // tenant-scoped, before any edge copy.
    const evCanonical = canonicalWrites.find((w) => w.entityType === "execution_evidence");
    expect(evCanonical).toBeTruthy();
    expect(evCanonical!.tenantId).toBe("tenant-cz");
    expect(evCanonical!.canonicalId).toBe(body.evidence_entity);
    const workCanonical = canonicalWrites.find((w) => w.entityType === "work");
    expect(workCanonical).toBeTruthy();
    expect(workCanonical!.canonicalId).toBe("ent_work_cz_production_health");
    expect(workCanonical!.status).toBe("attention_required");
    expect((workCanonical!.payload as Record<string, unknown>).finding).toContain("unhealthy");

    // EDGE — D1 spine_entities holds the same serving copies for the
    // projection fallback path.
    const entities = (db as unknown as { _entities: Row[] })._entities;
    const ev = entities.find((e) => e.entity_type === "execution_evidence");
    expect(ev).toBeTruthy();
    const evData = JSON.parse(String(ev!.data));
    expect(evData.work_id).toBe("ent_work_cz_production_health");
    expect(evData.handoff_id).toBe(executingPackage.package_id);
    expect(evData.host).toBe("devin");
    expect(evData.providers).toEqual(["github", "cloudflare-api"]);
    expect(ev!.status).toBe("needs_review");

    const work = entities.find((e) => e.id === "ent_work_cz_production_health");
    expect(work!.status).toBe("attention_required");
    const workData = JSON.parse(String(work!.data));
    expect(workData.finding).toContain("unhealthy");
    expect(workData.evidence_refs).toContain(body.evidence_entity);
    expect(workData.last_execution.handoff_id).toBe(executingPackage.package_id);
    expect(workData.last_reconciled_at).toBeTruthy();
  });

  it("fails closed without a canonical binding — no D1-only reconciliation", async () => {
    const db = createClaimedDb({
      packages: [{ ...executingPackage }],
      entities: [{ ...workEntity }],
    });
    const res = await routeHostExecutionRequest(
      outcomeRequest({
        handoff_id: executingPackage.package_id,
        status: "partial",
        source: "devin",
        idempotency_key: "outcome-x0",
        evidence: [{ kind: "drift.verdict" }],
        reconciliation: { finding: "unhealthy", work_status: "attention_required" },
      }),
      { DB: db }, // no HYPERDRIVE — canonical pool unbound
      outcomeActor
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as { package_state: string; evidence_entity: string | null };
    // The handoff outcome is recorded but reconciliation visibly failed —
    // evidence_entity is null, and critically NO spine_entities D1 write
    // occurred: the edge store must not accumulate canonical-looking state
    // that Neon never saw.
    expect(body.evidence_entity).toBeNull();
    expect(canonicalWrites).toHaveLength(0);
    const entities = (db as unknown as { _entities: Row[] })._entities;
    expect(entities.find((e) => e.entity_type === "execution_evidence")).toBeUndefined();
    const work = entities.find((e) => e.id === "ent_work_cz_production_health");
    expect(work!.status).toBe("in_progress"); // untouched — no reconcile
  });

  it("a successful execution alone does not resolve the Work", async () => {
    const db = createClaimedDb({
      packages: [{ ...executingPackage }],
      entities: [{ ...workEntity }],
    });
    const res = await routeHostExecutionRequest(
      outcomeRequest({
        handoff_id: executingPackage.package_id,
        status: "success",
        source: "devin",
        idempotency_key: "outcome-x2",
        evidence: [],
        reconciliation: { finding: "Deployment verified healthy" },
      }),
      { DB: db, HYPERDRIVE: hyperdrive },
      outcomeActor
    );
    expect(res?.status).toBe(200);
    const work = (db as unknown as { _entities: Row[] })._entities.find(
      (e) => e.id === "ent_work_cz_production_health"
    );
    // COMPLETED handoff ≠ resolved Work — it stays in_progress unless the
    // reconciler explicitly reports a resolved finding.
    expect(work!.status).toBe("in_progress");
  });

  it("does not verify a write from matching projection metadata without a bound desired-effect contract", async () => {
    const verifiedPackage = {
      ...executingPackage,
      package_id: "pkg-verify-1",
      created_at: "2026-09-29T10:00:00.000Z",
      payload_json: JSON.stringify({
        action: { kind: "update", target: "acct-7" },
        work: { id: "ent_work_cz_production_health" },
        resolved_routes: [{ capabilityId: "crm.account.update", provider: "salesforce" }],
      }),
    };
    const db = createClaimedDb({
      packages: [{ ...verifiedPackage }],
      entities: [
        { ...workEntity },
        {
          id: "e-acct7",
          tenant_id: "tenant-cz",
          source_id: "acct-7",
          entity_type: "account",
          status: "active",
          data: JSON.stringify({ name: "Acme" }),
          updated_at: "2026-09-29T10:04:00.000Z", // post-dispatch materialization
        },
      ],
    });
    const res = await routeHostExecutionRequest(
      outcomeRequest({
        handoff_id: "pkg-verify-1",
        status: "success",
        source: "devin",
        idempotency_key: "outcome-v1",
        evidence: [],
      }),
      { DB: db, HYPERDRIVE: hyperdrive },
      outcomeActor
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as {
      verification?: { state: string };
      evidence_entity: string;
      reconciled: boolean;
    };
    expect(body.verification?.state).toBe("unverifiable");
    expect(body.evidence_entity).toMatch(/^ent_ev_/);
    expect(body.reconciled).toBe(false);

    // Report persisted; no approved desired assertion or independent source provenance is bound.
    const verifyUpdate = (db as { _inserted: { table: string; binds: unknown[] }[] })._inserted.find(
      (i) => i.table.includes("UPDATE outcome_events")
    );
    expect(verifyUpdate).toBeTruthy();
    expect(verifyUpdate!.binds[0]).toBeNull();

    // Canonical persistence of a report does not make its claimed result verified.
    const ev = (db as unknown as { _entities: Row[] })._entities.find(
      (e) => e.entity_type === "execution_evidence"
    );
    expect(ev).toBeTruthy();
    expect(ev!.status).toBe("host_reported_success");
    const evData = JSON.parse(String(ev!.data));
    expect(evData.verification.state).toBe("unverifiable");
    expect(evData.verification.observation_sources).toEqual([]);
  });

  it("does not complete Work from reporter work_status without verified reconciliation", async () => {
    const db = createClaimedDb({
      packages: [{ ...executingPackage }],
      entities: [{ ...workEntity }],
    });
    const res = await routeHostExecutionRequest(
      outcomeRequest({
        handoff_id: executingPackage.package_id,
        status: "success",
        source: "devin",
        idempotency_key: "outcome-work-status-bypass",
        evidence: [],
        reconciliation: { finding: "Looks done", work_status: "completed" },
      }),
      { DB: db, HYPERDRIVE: hyperdrive },
      outcomeActor
    );
    expect(res?.status).toBe(200);
    const work = (db as unknown as { _entities: Row[] })._entities.find(
      (e) => e.id === "ent_work_cz_production_health"
    );
    expect(work!.status).toBe("in_progress");
  });

  it("an unobservable success report stays unverified", async () => {
    const db = createClaimedDb({
      packages: [{ ...executingPackage }],
      entities: [{ ...workEntity }],
    });
    const res = await routeHostExecutionRequest(
      outcomeRequest({
        handoff_id: executingPackage.package_id,
        status: "success",
        source: "devin",
        idempotency_key: "outcome-unverifiable",
        evidence: [],
      }),
      { DB: db, HYPERDRIVE: hyperdrive },
      outcomeActor
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as { verification?: { state: string }; reconciled: boolean; evidence_entity: string };
    expect(body.verification?.state).toBe("unverifiable");
    expect(body.evidence_entity).toMatch(/^ent_ev_/);
    expect(body.reconciled).toBe(false);
    const verifyUpdate = (db as { _inserted: { table: string; binds: unknown[] }[] })._inserted.find(
      (i) => i.table.includes("UPDATE outcome_events")
    );
    // UPDATE ran (envelope persisted) but verified_at stayed null
    expect(verifyUpdate).toBeTruthy();
    expect(verifyUpdate!.binds[0]).toBeNull();
    const ev = (db as unknown as { _entities: Row[] })._entities.find(
      (e) => e.entity_type === "execution_evidence"
    );
    expect(ev!.status).toBe("host_reported_success");
  });

  it.each([
    actor,
    { ...outcomeActor, userId: "another-principal" },
    { ...outcomeActor, hostAdapter: "another-host" },
    { ...outcomeActor, tenantId: "another-tenant" },
  ])("rejects outcome and replay from a non-owning principal %j before writes", async (reporter) => {
    const db = createClaimedDb({ packages: [{ ...executingPackage }], entities: [{ ...workEntity }] });
    const response = await routeHostExecutionRequest(outcomeRequest({
      handoff_id: executingPackage.package_id, status: "success", source: "devin", idempotency_key: "foreign-report",
    }), { DB: db, HYPERDRIVE: hyperdrive }, reporter);
    expect([403, 404]).toContain(response?.status);
    expect(db._inserted).toEqual([]);
    expect(canonicalWrites).toEqual([]);
  });

  const observableReadPackage = {
    ...executingPackage,
    package_id: "pkg-read-verified",
    created_at: "2026-09-29T10:00:00.000Z",
    payload_json: JSON.stringify({
      action: { kind: "read", target: "acct-7" },
      work: { id: "ent_work_cz_production_health" },
      resolved_routes: [{ capabilityId: "crm.account.read", provider: "salesforce" }],
    }),
  };
  const observedAccount = {
    id: "e-acct7", tenant_id: "tenant-cz", source_id: "acct-7", entity_type: "account",
    status: "active", data: JSON.stringify({ name: "Acme" }), updated_at: "2026-09-29T10:04:00.000Z",
  };

  it.each([true, false])("reports reconciliation only when independently verified read evidence is canonical (binding=%s)", async (bound) => {
    const db = createClaimedDb({ packages: [{ ...observableReadPackage }], entities: [{ ...workEntity }, { ...observedAccount }] });
    const response = await routeHostExecutionRequest(outcomeRequest({
      handoff_id: observableReadPackage.package_id, status: "success", source: "devin",
      idempotency_key: `read-${bound}`, evidence: [],
    }), { DB: db, ...(bound ? { HYPERDRIVE: hyperdrive } : {}) }, outcomeActor);
    expect(response?.status).toBe(200);
    const result = await response!.json() as { verification: { state: string }; reconciled: boolean; evidence_entity: string | null };
    expect(result.verification.state).toBe("reconciled");
    expect(result.reconciled).toBe(bound);
    expect((result as { package_state?: string }).package_state).toBe(bound ? "COMPLETED" : "AWAITING_OUTCOME");
    if (bound) expect(result.evidence_entity).toMatch(/^ent_ev_/);
    else expect(result.evidence_entity).toBeNull();
  });

  it("does not promote structured reporter effects into verified Work", async () => {
    const pkg = { ...executingPackage, package_id: "pkg-reporter-only", payload_json: JSON.stringify({
      action: { kind: "update", target: "acct-7" },
      work: { id: "ent_work_cz_production_health" },
      resolved_routes: [{ capabilityId: "crm.account.update", provider: "salesforce" }],
    }) };
    const db = createClaimedDb({ packages: [pkg], entities: [{ ...workEntity }] });
    const response = await routeHostExecutionRequest(outcomeRequest({
      handoff_id: pkg.package_id, status: "success", source: "devin", idempotency_key: "reporter-only",
      evidence: [{ kind: "crm_account", details: { operation: "update", target_type: "salesforce_account", target_id: "acct-7" } }],
      reconciliation: { work_status: "resolved", observed_effects: [{
        kind: "crm_account", operation: "update", target_type: "salesforce_account", target_id: "acct-7",
      }] },
    }), { DB: db, HYPERDRIVE: hyperdrive }, outcomeActor);
    expect(response?.status).toBe(200);
    const result = await response!.json() as { verification: { state: string }; reconciled: boolean; evidence_entity: string };
    expect(result.verification.state).toBe("unverifiable");
    expect(result.reconciled).toBe(false);
    expect(result.evidence_entity).toMatch(/^ent_ev_/);
    expect(db._entities.find((entity) => entity.id === workEntity.id)?.status).toBe("in_progress");
    expect(db._entities.find((entity) => entity.entity_type === "execution_evidence")?.status).toBe("host_reported_success");
  });

  it("re-verifies stored replay claims and clears a stale verified timestamp", async () => {
    const pkg = { ...executingPackage, state: "COMPLETED" };
    const db = createClaimedDb({
      packages: [pkg], entities: [{ ...workEntity }],
      outcomes: [{
        id: "old-outcome", package_id: pkg.package_id, status: "success", idempotency_key: "replay-unverified",
        occurred_at: "2026-09-29T10:00:00.000Z", verified_at: "2026-09-29T10:00:00.000Z",
        evidence_json: JSON.stringify({ evidence: [], reconciliation: { work_status: "resolved" }, verification: { state: "reconciled" } }),
      }],
    });
    const response = await routeHostExecutionRequest(outcomeRequest({
      handoff_id: pkg.package_id, status: "success", source: "devin", idempotency_key: "replay-unverified",
    }), { DB: db, HYPERDRIVE: hyperdrive }, outcomeActor);
    expect(response?.status).toBe(200);
    const result = await response!.json() as { duplicate: boolean; verification: { state: string }; reconciled: boolean; evidence_entity: string };
    expect(result.duplicate).toBe(true);
    expect((result as { package_state?: string }).package_state).toBe("AWAITING_OUTCOME");
    expect(result.verification.state).toBe("unverifiable");
    expect(result.reconciled).toBe(false);
    expect(result.evidence_entity).toMatch(/^ent_ev_/);
    const update = db._inserted.find((entry) => entry.table.includes("UPDATE outcome_events"));
    expect(update).toBeTruthy();
    expect(update!.binds[0]).toBeNull();
    expect(JSON.parse(String(update!.binds[1])).verification.state).toBe("unverifiable");
    expect(db._entities.find((entity) => entity.id === workEntity.id)?.status).toBe("in_progress");
  });

  const proposedPackage = {
    package_id: "ff48cbb7-db91-4b3d-9937-5b5e2f085def",
    tenant_id: "tenant-cz",
    adapter_target: "host:devin",
    state: "PROPOSED",
    payload_json: JSON.stringify({ action: { kind: "repo.write", target: "x" } }),
  };

  function approveRequest(id: string, body: unknown): Request {
    return new Request(`https://gw/api/v1/handoff/${id}/approve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("owner approves a PROPOSED write-class package", async () => {
    const db = createDb({ packages: [{ ...proposedPackage }] });
    const res = await routeHostExecutionRequest(
      approveRequest(proposedPackage.package_id, { decision: "approved" }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as Record<string, unknown>;
    expect(body.state).toBe("APPROVED");
    expect(body.from_state).toBe("PROPOSED");
    const audit = (db as unknown as { _inserted: { table: string; binds: unknown[] }[] })._inserted.find(
      (i) => i.table.includes("INSERT INTO governance_audit_log")
    );
    expect(audit).toBeTruthy();
    expect(audit!.binds[4]).toBe("allowed"); // decision column
  });

  it("owner rejection cancels a PROPOSED package", async () => {
    const db = createDb({ packages: [{ ...proposedPackage }] });
    const res = await routeHostExecutionRequest(
      approveRequest(proposedPackage.package_id, { decision: "rejected", reason: "out of scope" }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(200);
    const body = (await res!.json()) as Record<string, unknown>;
    expect(body.state).toBe("CANCELLED");
  });

  it("denies approval to non-owner roles", async () => {
    const db = createDb({ packages: [{ ...proposedPackage }] });
    const res = await routeHostExecutionRequest(
      approveRequest(proposedPackage.package_id, { decision: "approved" }),
      { DB: db },
      { ...actor, role: "member" }
    );
    expect(res?.status).toBe(403);
    const body = (await res!.json()) as Record<string, unknown>;
    expect(body.error).toBe("approval_role_denied");
  });

  it("host actors can never approve", async () => {
    const db = createDb({ packages: [{ ...proposedPackage }] });
    const res = await routeHostExecutionRequest(
      approveRequest(proposedPackage.package_id, { decision: "approved" }),
      { DB: db },
      { ...actor, role: "host", hostAdapter: "devin" }
    );
    expect(res?.status).toBe(403);
    const body = (await res!.json()) as Record<string, unknown>;
    expect(body.error).toBe("host_cannot_approve");
  });

  it("approving a terminal package is an invalid transition", async () => {
    const db = createDb({ packages: [{ ...proposedPackage, state: "COMPLETED" }] });
    const res = await routeHostExecutionRequest(
      approveRequest(proposedPackage.package_id, { decision: "approved" }),
      { DB: db },
      actor
    );
    expect(res?.status).toBe(409);
    const body = (await res!.json()) as Record<string, unknown>;
    expect(String(body.error)).toContain("invalid_transition");
  });

  it("another tenant cannot see the package to approve", async () => {
    const db = createDb({ packages: [{ ...proposedPackage }] });
    const res = await routeHostExecutionRequest(
      approveRequest(proposedPackage.package_id, { decision: "approved" }),
      { DB: db },
      { ...actor, tenantId: "tenant-other" }
    );
    expect(res?.status).toBe(404);
    const body = (await res!.json()) as Record<string, unknown>;
    expect(body.error).toBe("handoff_not_found");
  });
});
