import { describe, expect, it } from "vitest";
import {
  ACTIVATION_STEP_IDS,
  handleActivationRunRequest,
  type ActivationRunDeps,
  type ActivationRunView,
  type ActivationRunScope,
  type DiscoveredSource,
  type HydrationCoverageReport,
  type HydrationDomainInput,
} from "./activation-run";

type RunResponse = { run: ActivationRunView; error?: string; expected?: string };

// ---------------------------------------------------------------------------
// In-memory D1 double — dispatches on the statements this module issues.
// ---------------------------------------------------------------------------

interface FakeState {
  runs: Record<string, unknown>[];
  steps: Record<string, unknown>[];
  evidence: Record<string, unknown>[];
  bindings: Record<string, unknown>[];
  activations: Record<string, unknown>[];
  plans: Record<string, unknown>[];
}

function fakeDb(state: FakeState) {
  return {
    async batch(statements: { run: () => Promise<unknown> }[]) {
      const results = [];
      for (const statement of statements) results.push(await statement.run());
      return results;
    },
    prepare(sql: string) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        async first<T>() {
          if (normalized.startsWith("SELECT * FROM platform_activation_runs WHERE run_id")) {
            const [runId, tenantId, workspaceId] = args;
            return (state.runs.find(
              (r) =>
                r.run_id === runId && r.tenant_id === tenantId && r.workspace_id === workspaceId
            ) ?? null) as T | null;
          }
          if (normalized.includes("FROM workspace_activations")) {
            const [tenantId, workspaceId] = args;
            const rows = state.activations
              .filter((r) => r.tenant_id === tenantId && r.workspace_id === workspaceId)
              .sort((a, b) => Number(b.version) - Number(a.version));
            return (rows[0] ?? null) as T | null;
          }
          return null;
        },
        async all<T>() {
          if (normalized.startsWith("SELECT * FROM platform_activation_runs WHERE tenant_id")) {
            const [tenantId, workspaceId, limit] = args;
            const rows = state.runs
              .filter((r) => r.tenant_id === tenantId && r.workspace_id === workspaceId)
              .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
              .slice(0, Number(limit));
            return { results: rows as T[] };
          }
          if (normalized.startsWith("SELECT * FROM platform_activation_steps")) {
            const [runId, tenantId] = args;
            return {
              results: state.steps
                .filter((s) => s.run_id === runId && s.tenant_id === tenantId)
                .sort((a, b) => Number(a.ordinal) - Number(b.ordinal)) as T[],
            };
          }
          if (normalized.startsWith("SELECT * FROM platform_hydration_plans")) {
            const [runId, tenantId] = args;
            return {
              results: state.plans
                .filter((p) => p.run_id === runId && p.tenant_id === tenantId)
                .sort((a, b) => String(a.domain).localeCompare(String(b.domain))) as T[],
            };
          }
          if (normalized.startsWith("SELECT * FROM platform_activation_evidence")) {
            const [runId, tenantId] = args;
            return {
              results: state.evidence.filter(
                (e) => e.run_id === runId && e.tenant_id === tenantId
              ) as T[],
            };
          }
          return { results: [] as T[] };
        },
        async run() {
          if (normalized.startsWith("INSERT INTO platform_activation_runs")) {
            const [
              run_id,
              tenant_id,
              workspace_id,
              actor_id,
              source_kind,
              source_ref,
              status,
              current_step,
              plan_hash,
              config_version,
              failure_code,
              failure_message,
              created_at,
              updated_at,
              completed_at,
            ] = args;
            state.runs.push({
              run_id,
              tenant_id,
              workspace_id,
              actor_id,
              source_kind,
              source_ref,
              status,
              current_step,
              plan_hash,
              config_version,
              failure_code,
              failure_message,
              created_at,
              updated_at,
              completed_at,
            });
          } else if (normalized.startsWith("INSERT INTO platform_activation_steps")) {
            const [run_id, tenant_id, step_id, ordinal] = args;
            state.steps.push({
              run_id,
              tenant_id,
              step_id,
              ordinal,
              status: "pending",
              attempt: 0,
              detail: null,
              failure_code: null,
              failure_message: null,
              started_at: null,
              finished_at: null,
            });
          } else if (normalized.startsWith("INSERT INTO platform_activation_evidence")) {
            const [
              evidence_id,
              run_id,
              tenant_id,
              step_id,
              kind,
              source,
              digest,
              payload_json,
              recorded_at,
            ] = args;
            state.evidence.push({
              evidence_id,
              run_id,
              tenant_id,
              step_id,
              kind,
              source,
              digest,
              payload_json,
              recorded_at,
            });
          } else if (normalized.startsWith("INSERT OR REPLACE INTO platform_hydration_plans")) {
            const [
              run_id,
              tenant_id,
              workspace_id,
              domain,
              requirement,
              coverage_state,
              freshness_at,
              context_hash,
              expires_at,
              confidence,
              freshness_window_seconds,
              source_ids_json,
              basis,
              evaluated_at,
            ] = args;
            state.plans = state.plans.filter((p) => !(p.run_id === run_id && p.domain === domain));
            state.plans.push({
              run_id,
              tenant_id,
              workspace_id,
              domain,
              requirement,
              coverage_state,
              freshness_at,
              context_hash,
              expires_at,
              confidence,
              freshness_window_seconds,
              source_ids_json,
              basis,
              evaluated_at,
            });
          } else if (normalized.startsWith("INSERT OR REPLACE INTO spine_activation_bindings")) {
            const [
              run_id,
              tenant_id,
              connector_binding_id,
              spine_connection_id,
              credential_ref,
              created_at,
            ] = args;
            state.bindings.push({
              run_id,
              tenant_id,
              connector_binding_id,
              spine_connection_id,
              credential_ref,
              created_at,
            });
          } else if (normalized.startsWith("INSERT INTO workspace_activations")) {
            const [
              workspace_id,
              version,
              tenant_id,
              actor_id,
              config_json,
              content_hash,
              created_at,
            ] = args;
            state.activations.push({
              workspace_id,
              version,
              tenant_id,
              actor_id,
              config_json,
              content_hash,
              created_at,
            });
          } else if (normalized.startsWith("UPDATE platform_activation_steps")) {
            const [
              status,
              attempt,
              detail,
              failure_code,
              failure_message,
              started_at,
              finished_at,
              run_id,
              tenant_id,
              step_id,
            ] = args;
            const row = state.steps.find(
              (s) => s.run_id === run_id && s.tenant_id === tenant_id && s.step_id === step_id
            );
            if (row) {
              Object.assign(row, {
                status,
                attempt,
                detail,
                failure_code,
                failure_message,
                started_at: started_at ?? row.started_at,
                finished_at,
              });
            }
          } else if (normalized.startsWith("UPDATE platform_activation_runs")) {
            const [
              status,
              current_step,
              plan_hash,
              config_version,
              failure_code,
              failure_message,
              completed_at,
              updated_at,
              run_id,
              tenant_id,
            ] = args;
            const row = state.runs.find((r) => r.run_id === run_id && r.tenant_id === tenant_id);
            if (row) {
              Object.assign(row, {
                status,
                current_step,
                plan_hash: plan_hash ?? row.plan_hash,
                config_version: config_version ?? row.config_version,
                failure_code,
                failure_message,
                completed_at,
                updated_at,
              });
            }
          }
          return { success: true, meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

const VALID_CONFIG = {
  governancePosture: "standard",
  projectionDepth: "standard",
  agents: ["spine-twin", "governed-executor"],
  memory: {
    personalMemory: true,
    workingMemoryRetentionDays: 7,
    organizationalPromotion: { mode: "review_required", approver: "reviewer" },
  },
};

const NOW = "2026-11-05T00:00:00.000Z";

// A discovered connection is a context hint: authorization, health and the
// activated capabilities are separate facts.
const SOURCE: DiscoveredSource = {
  id: "salesforce",
  name: "Salesforce",
  kind: "provider",
  via: "connected_ecosystem",
  authorization: "authorized",
  health: "active",
  capabilityIds: ["cap_crm_read"],
};

/** One owner-reported domain: refreshed an hour ago, expires later today. */
function reportedDomain(
  domain: string,
  overrides: Partial<HydrationDomainInput> = {}
): HydrationDomainInput {
  return {
    domain,
    requirement: "required",
    sourceIds: ["salesforce"],
    freshnessAt: "2026-11-04T23:00:00.000Z",
    contextHash: `hash-${domain}`,
    expiresAt: "2026-11-05T12:00:00.000Z",
    confidence: 0.8,
    ...overrides,
  };
}

function coverageReport(
  domains: HydrationDomainInput[],
  freshnessWindowSeconds: number | null = 86_400
): HydrationCoverageReport {
  return { domains, freshnessWindowSeconds };
}

const COVERED_REPORT = coverageReport([
  reportedDomain("customer"),
  reportedDomain("commercial"),
  reportedDomain("support", { requirement: "supporting" }),
]);

function harness(overrides: Partial<ActivationRunDeps> = {}) {
  const state: FakeState = {
    runs: [],
    steps: [],
    evidence: [],
    bindings: [],
    activations: [],
    plans: [],
  };
  const db = fakeDb(state);
  const clock = { now: NOW };
  let counter = 0;
  const deps: ActivationRunDeps = {
    db: db as unknown as D1Database,
    resolveWorkspaceId: async () => "wks_primary",
    loadWorkRole: async () => "founder",
    discoverSources: async () => [SOURCE],
    readHydrationCoverage: async () => COVERED_REPORT,
    // Genuine readback: reads what the configuration step actually wrote.
    readPersistedActivation: async (tenantId, workspaceId) => {
      const rows = state.activations
        .filter((r) => r.tenant_id === tenantId && r.workspace_id === workspaceId)
        .sort((a, b) => Number(b.version) - Number(a.version));
      const latest = rows[0];
      return latest
        ? { version: Number(latest.version), contentHash: String(latest.content_hash) }
        : null;
    },
    invalidateProjections: async () => ({ ok: true, keys: ["tenant:wks_primary"] }),
    now: () => clock.now,
    newId: () => `id-${++counter}`,
    ...overrides,
  };
  return { state, deps, clock };
}

const OWNER: ActivationRunScope = {
  tenantId: "tenant-a",
  actorId: "user-1",
  membershipRole: "owner",
};

function call(
  deps: ActivationRunDeps,
  scope: ActivationRunScope,
  path: string,
  init?: { method?: string; body?: unknown }
): Promise<Response> {
  return handleActivationRunRequest(
    new Request(`https://gateway.test${path}`, {
      method: init?.method ?? "GET",
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
      headers: { "Content-Type": "application/json" },
    }),
    scope,
    deps,
    "https://activation.test"
  );
}

async function startRun(deps: ActivationRunDeps, scope: ActivationRunScope = OWNER) {
  const res = await call(deps, scope, "/api/v1/activation/runs", {
    method: "POST",
    body: { sourceKind: "connector", sourceRef: "salesforce" },
  });
  const body = (await res.json()) as { run: { runId: string } };
  return { res, runId: body.run.runId };
}

async function step(
  deps: ActivationRunDeps,
  runId: string,
  stepId: string,
  body: unknown = {},
  scope: ActivationRunScope = OWNER
) {
  const res = await call(deps, scope, `/api/v1/activation/runs/${runId}/steps/${stepId}`, {
    method: "POST",
    body,
  });
  return { res, body: (await res.json()) as RunResponse };
}

/** Walk discovery → configuration, stopping before binding. */
async function advanceToConfiguration(deps: ActivationRunDeps, runId: string) {
  await step(deps, runId, "discovery");
  await step(deps, runId, "consent", { sourceId: "salesforce", grantedScopes: ["read"] });
  return step(deps, runId, "configuration", { config: VALID_CONFIG });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("activation run — configuration is not activation", () => {
  it("saving configuration leaves the run in progress, never ready", async () => {
    const { deps } = harness();
    const { runId } = await startRun(deps);
    const { res, body } = await advanceToConfiguration(deps, runId);

    expect(res.status).toBe(200);
    expect(body.run.status).toBe("in_progress");
    expect(body.run.currentStep).toBe("binding");
    expect(body.run.configVersion).toBe(1);
    expect(body.run.planHash).toMatch(/^[0-9a-f]{64}$/);

    const configuration = body.run.steps.find((s) => s.stepId === "configuration")!;
    expect(configuration.status).toBe("succeeded");
    expect(configuration.evidence[0].kind).toBe("configuration");
    expect(configuration.evidence[0].payload.version).toBe(1);
  });

  it("reuses the version when the same configuration is saved again", async () => {
    const { deps, state } = harness();
    const { runId } = await startRun(deps);
    await advanceToConfiguration(deps, runId);
    expect(state.activations).toHaveLength(1);

    const second = await startRun(deps);
    await advanceToConfiguration(deps, second.runId);
    expect(state.activations).toHaveLength(1);
  });
});

describe("activation run — failure is resumable from the exact failed step", () => {
  it("keeps current_step on the failed step and resumes there", async () => {
    const { deps } = harness();
    const { runId } = await startRun(deps);
    await step(deps, runId, "discovery");
    await step(deps, runId, "consent", { sourceId: "salesforce", grantedScopes: ["read"] });

    const failedStep = await step(deps, runId, "configuration", {
      config: { ...VALID_CONFIG, governancePosture: "none" },
    });
    expect(failedStep.res.status).toBe(409);
    expect(failedStep.body.run.status).toBe("failed");
    expect(failedStep.body.run.currentStep).toBe("configuration");
    expect(failedStep.body.run.failure!.code).toBe("configuration_invalid");
    expect(failedStep.body.run.nextAction).toMatchObject({
      kind: "retry",
      stepId: "configuration",
    });

    const resumed = await call(deps, OWNER, `/api/v1/activation/runs/${runId}/resume`, {
      method: "POST",
    });
    const resumedBody = (await resumed.json()) as RunResponse;
    expect(resumed.status).toBe(200);
    expect(resumedBody.run.status).toBe("in_progress");
    expect(resumedBody.run.currentStep).toBe("configuration");
    expect(resumedBody.run.failure).toBeNull();

    const retried = await step(deps, runId, "configuration", { config: VALID_CONFIG });
    expect(retried.res.status).toBe(200);
    expect(retried.body.run.currentStep).toBe("binding");
  });

  it("rejects a step executed out of order", async () => {
    const { deps } = harness();
    const { runId } = await startRun(deps);
    const { res, body } = await step(deps, runId, "binding", {
      connectorBindingId: "cb_1",
      spineConnectionId: "sc_1",
    });
    expect(res.status).toBe(409);
    expect(body.error).toBe("activation_step_out_of_order");
    expect(body.expected).toBe("discovery");
  });
});

describe("activation run — honest partial states", () => {
  it("awaits input when discovery finds no authorized source", async () => {
    const { deps } = harness({ discoverSources: async () => [] });
    const { runId } = await startRun(deps);
    const { res, body } = await step(deps, runId, "discovery");
    expect(res.status).toBe(409);
    expect(body.run.status).toBe("awaiting_input");
    expect(body.run.currentStep).toBe("discovery");
    expect(body.run.failure).toBeNull();
    expect(body.run.steps[0].detail).toContain("No connection is authorized");
  });

  it("blocks instead of claiming success when projection invalidation is unavailable", async () => {
    const { deps } = harness({
      invalidateProjections: async () => ({ ok: false, reason: "CONTEXT_FETCH_UNAVAILABLE" }),
    });
    const { runId } = await startRun(deps);
    await advanceToConfiguration(deps, runId);
    await step(deps, runId, "binding", {});
    await step(deps, runId, "hydration", {});

    const { res, body } = await step(deps, runId, "projection");
    expect(res.status).toBe(409);
    expect(body.run.status).toBe("blocked");
    expect(body.run.failure!.code).toBe("projection_invalidation_unavailable");
    expect(body.run.steps.find((s) => s.stepId === "projection")!.evidence[0].payload).toEqual({
      ok: false,
      reason: "CONTEXT_FETCH_UNAVAILABLE",
    });
  });

  it("blocks rather than inventing coverage when the owning services are unavailable", async () => {
    const { deps, state } = harness({
      readHydrationCoverage: async () => {
        throw new Error("owner down");
      },
    });
    const { runId } = await startRun(deps);
    await advanceToConfiguration(deps, runId);
    await step(deps, runId, "binding", {});
    const { res, body } = await step(deps, runId, "hydration", {});
    expect(res.status).toBe(409);
    expect(body.run.status).toBe("blocked");
    expect(body.run.currentStep).toBe("hydration");
    expect(body.run.failure!.code).toBe("hydration_coverage_unavailable");
    expect(body.run.coverage).toBeNull();
    expect(state.plans).toHaveLength(0);
  });

  it("blocks binding when the source is no longer authorized at use time", async () => {
    let authorization: DiscoveredSource["authorization"] = "authorized";
    const { deps } = harness({
      discoverSources: async () => [{ ...SOURCE, authorization }],
    });
    const { runId } = await startRun(deps);
    await advanceToConfiguration(deps, runId);
    authorization = "requires_auth";
    const { res, body } = await step(deps, runId, "binding", {});
    expect(res.status).toBe(409);
    expect(body.run.status).toBe("blocked");
    expect(body.run.failure!.code).toBe("binding_source_not_authorized");
  });

  it("blocks binding when the connection has no activated capability", async () => {
    const { deps } = harness({
      discoverSources: async () => [{ ...SOURCE, capabilityIds: [] }],
    });
    const { runId } = await startRun(deps);
    await advanceToConfiguration(deps, runId);
    const { body } = await step(deps, runId, "binding", {});
    expect(body.run.failure!.code).toBe("binding_no_activated_capability");
  });

  it("rejects any credential-shaped field from the browser", async () => {
    const { deps } = harness();
    const { runId } = await startRun(deps);
    await step(deps, runId, "discovery");
    const { res, body } = await step(deps, runId, "consent", {
      sourceId: "salesforce",
      grantedScopes: ["read"],
      accessToken: "should-never-be-accepted",
    });
    expect(res.status).toBe(422);
    expect(body.error).toBe("activation_credential_rejected");
  });
});

describe("activation run — hydration produces coverage, not quality", () => {
  async function hydrate(deps: ActivationRunDeps, runId: string) {
    await advanceToConfiguration(deps, runId);
    await step(deps, runId, "binding", {});
    return step(deps, runId, "hydration", {});
  }

  function domainOf(body: RunResponse, name: string) {
    return body.run.coverage!.domains.find((d) => d.domain === name);
  }

  it("records owner-reported freshness, hash, expiry and confidence per domain", async () => {
    const { deps, state } = harness();
    const { runId } = await startRun(deps);
    const { res, body } = await hydrate(deps, runId);

    expect(res.status).toBe(200);
    expect(body.run.coverage!.overall).toBe("covered");
    expect(body.run.coverage!.required).toMatchObject({ total: 2, covered: 2, stale: 0 });
    expect(domainOf(body, "customer")).toMatchObject({
      coverageState: "covered",
      freshness: "current",
      freshnessAt: "2026-11-04T23:00:00.000Z",
      contextHash: "hash-customer",
      expiresAt: "2026-11-05T12:00:00.000Z",
      confidence: 0.8,
    });
    expect(state.plans).toHaveLength(3);
    expect(
      body.run.steps.find((s) => s.stepId === "hydration")!.evidence[0].payload.qualityAssessed
    ).toBe(false);
  });

  it("reports a never-hydrated domain as unmet with confidence 0 and no hash or expiry", async () => {
    const { deps } = harness({
      readHydrationCoverage: async () =>
        coverageReport([
          reportedDomain("customer"),
          // The owner's stray values are ignored: no source means never hydrated.
          reportedDomain("commercial", { sourceIds: [], confidence: 0.9 }),
        ]),
    });
    const { runId } = await startRun(deps);
    const { res, body } = await hydrate(deps, runId);

    expect(res.status).toBe(200);
    expect(body.run.status).toBe("partial");
    expect(body.run.steps.find((s) => s.stepId === "hydration")!.status).toBe("partial");
    expect(domainOf(body, "commercial")).toMatchObject({
      coverageState: "unmet",
      freshness: "none",
      confidence: 0,
      contextHash: null,
      expiresAt: null,
      freshnessAt: null,
    });
    expect(body.run.coverage!.required).toMatchObject({ total: 2, covered: 1, unmet: 1 });
    expect(body.run.coverage!.overall).toBe("partial");
  });

  it("reports a domain whose owner gave no refresh time or hash as unknown, never current", async () => {
    const { deps } = harness({
      readHydrationCoverage: async () =>
        coverageReport([
          reportedDomain("customer", { contextHash: null, confidence: null }),
          reportedDomain("commercial"),
        ]),
    });
    const { runId } = await startRun(deps);
    const { body } = await hydrate(deps, runId);

    expect(domainOf(body, "customer")).toMatchObject({
      coverageState: "unknown",
      freshness: "unknown",
      confidence: null,
    });
    expect(body.run.coverage!.required).toMatchObject({ covered: 1, unknown: 1 });
    expect(body.run.status).toBe("partial");
  });

  it("reports a domain refreshed outside the configured window as stale", async () => {
    const { deps } = harness({
      readHydrationCoverage: async () =>
        coverageReport(
          [
            reportedDomain("customer", { expiresAt: "2026-11-06T00:00:00.000Z" }),
            reportedDomain("commercial", { expiresAt: "2026-11-06T00:00:00.000Z" }),
          ],
          1_800
        ),
    });
    const { runId } = await startRun(deps);
    const { body } = await hydrate(deps, runId);

    expect(domainOf(body, "customer")!.freshness).toBe("stale");
    expect(body.run.coverage!.required).toMatchObject({ covered: 0, stale: 2 });
    expect(body.run.status).toBe("partial");
  });

  it("never reaches ready while a required domain is not current", async () => {
    const { deps } = harness({
      readHydrationCoverage: async () =>
        coverageReport([
          reportedDomain("customer"),
          reportedDomain("commercial", { sourceIds: [] }),
        ]),
    });
    const { runId } = await startRun(deps);
    await hydrate(deps, runId);
    await step(deps, runId, "projection");
    const { body } = await step(deps, runId, "verification");

    expect(body.run.status).toBe("partial");
    expect(body.run.completedAt).toBeNull();
    expect(body.run.nextAction.stepId).toBe("hydration");
  });

  it("shows a verified run as partial once its coverage passes expiry", async () => {
    const { deps, state, clock } = harness();
    const { runId } = await startRun(deps);
    await hydrate(deps, runId);
    await step(deps, runId, "projection");
    const verified = await step(deps, runId, "verification");
    expect(verified.body.run.status).toBe("ready");

    // Past the owner's expires_at (12:00): derived at read time, not stored.
    clock.now = "2026-11-05T13:00:00.000Z";
    const res = await call(deps, OWNER, `/api/v1/activation/runs/${runId}`);
    const body = (await res.json()) as RunResponse;

    expect(body.run.status).toBe("partial");
    expect(body.run.coverage!.required).toMatchObject({ covered: 0, stale: 2 });
    expect(domainOf(body, "customer")!.freshness).toBe("stale");
    expect(body.run.nextAction).toMatchObject({ kind: "execute", stepId: "hydration" });
    expect(state.runs[0]?.status).toBe("ready");
  });

  it("re-evaluates a lapsed run, reopens projection and verification, and returns to ready", async () => {
    const { deps, clock } = harness();
    const { runId } = await startRun(deps);
    await hydrate(deps, runId);
    await step(deps, runId, "projection");
    await step(deps, runId, "verification");

    clock.now = "2026-11-05T13:00:00.000Z";
    deps.readHydrationCoverage = async () =>
      coverageReport([
        reportedDomain("customer", {
          freshnessAt: "2026-11-05T12:30:00.000Z",
          expiresAt: "2026-11-06T00:00:00.000Z",
        }),
        reportedDomain("commercial", {
          freshnessAt: "2026-11-05T12:30:00.000Z",
          expiresAt: "2026-11-06T00:00:00.000Z",
        }),
      ]);

    const rehydrated = await step(deps, runId, "hydration", {});
    expect(rehydrated.res.status).toBe(200);
    expect(rehydrated.body.run.status).toBe("in_progress");
    expect(rehydrated.body.run.currentStep).toBe("projection");
    const reopened = rehydrated.body.run.steps.filter((s) =>
      ["projection", "verification"].includes(s.stepId)
    );
    expect(reopened.every((s) => s.status === "pending")).toBe(true);

    await step(deps, runId, "projection");
    const final = await step(deps, runId, "verification");
    expect(final.body.run.status).toBe("ready");
  });
});

describe("activation run — verification is the only path to ready", () => {
  async function runToVerification(deps: ActivationRunDeps, runId: string) {
    await advanceToConfiguration(deps, runId);
    await step(deps, runId, "binding", {});
    await step(deps, runId, "hydration", {});
    await step(deps, runId, "projection");
  }

  it("reaches ready only after readback matches the plan", async () => {
    const { deps } = harness();
    const { runId } = await startRun(deps);
    await runToVerification(deps, runId);

    const { res, body } = await step(deps, runId, "verification");
    expect(res.status).toBe(200);
    expect(body.run.status).toBe("ready");
    expect(body.run.completedAt).toBe("2026-11-05T00:00:00.000Z");
    expect(body.run.nextAction).toEqual({
      kind: "none",
      stepId: null,
      label: "Activation verified",
    });

    const verification = body.run.steps.find((s) => s.stepId === "verification")!;
    expect(verification.evidence[0].kind).toBe("readback");
    expect(verification.evidence[0].payload.matchesPlan).toBe(true);
  });

  it("fails the run when readback does not match the plan", async () => {
    const { deps } = harness({
      readPersistedActivation: async () => ({ version: 1, contentHash: "f".repeat(64) }),
    });
    const { runId } = await startRun(deps);
    await runToVerification(deps, runId);

    const { res, body } = await step(deps, runId, "verification");
    expect(res.status).toBe(409);
    expect(body.run.status).toBe("failed");
    expect(body.run.failure!.code).toBe("verification_mismatch");
    expect(body.run.currentStep).toBe("verification");
  });

  it("fails when no persisted record exists at all", async () => {
    const { deps } = harness({ readPersistedActivation: async () => null });
    const { runId } = await startRun(deps);
    await runToVerification(deps, runId);
    const { body } = await step(deps, runId, "verification");
    expect(body.run.failure!.code).toBe("verification_record_missing");
  });
});

describe("activation run — tenant isolation", () => {
  it("a second tenant cannot read the first tenant's run", async () => {
    const { deps } = harness();
    const { runId } = await startRun(deps);

    const otherTenant: ActivationRunScope = {
      tenantId: "tenant-b",
      actorId: "user-2",
      membershipRole: "owner",
    };
    const res = await call(deps, otherTenant, `/api/v1/activation/runs/${runId}`);
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "activation_run_not_found" });
  });

  it("a second tenant's run list is empty", async () => {
    const { deps } = harness();
    await startRun(deps);
    const res = await call(
      deps,
      { tenantId: "tenant-b", actorId: "user-2", membershipRole: "owner" },
      "/api/v1/activation/runs"
    );
    expect(((await res.json()) as { runs: unknown[] }).runs).toEqual([]);
  });

  it("a second tenant cannot execute a step on the first tenant's run", async () => {
    const { deps } = harness();
    const { runId } = await startRun(deps);
    const res = await call(
      deps,
      { tenantId: "tenant-b", actorId: "user-2", membershipRole: "owner" },
      `/api/v1/activation/runs/${runId}/steps/discovery`,
      { method: "POST", body: {} }
    );
    expect(res.status).toBe(404);
  });
});

describe("activation run — authorization", () => {
  it("a member may read but not start a run", async () => {
    const { deps } = harness();
    const member: ActivationRunScope = {
      tenantId: "tenant-a",
      actorId: "user-3",
      membershipRole: "member",
    };
    const start = await call(deps, member, "/api/v1/activation/runs", {
      method: "POST",
      body: { sourceKind: "connector", sourceRef: "salesforce" },
    });
    expect(start.status).toBe(403);

    const list = await call(deps, member, "/api/v1/activation/runs");
    expect(list.status).toBe(200);
  });

  it("a caller with no membership is refused", async () => {
    const { deps } = harness();
    const res = await call(
      deps,
      { tenantId: "tenant-a", actorId: "user-4", membershipRole: null },
      "/api/v1/activation/runs"
    );
    expect(res.status).toBe(403);
  });

  it("a caller with no tenant is refused", async () => {
    const { deps } = harness();
    const res = await call(
      deps,
      { tenantId: null, actorId: "user-5", membershipRole: "owner" },
      "/api/v1/activation/runs"
    );
    expect(res.status).toBe(409);
  });

  it("refuses agents the actor's work role does not authorize", async () => {
    const { deps } = harness({ loadWorkRole: async () => "sales-rep" });
    const { runId } = await startRun(deps);
    await step(deps, runId, "discovery");
    await step(deps, runId, "consent", { sourceId: "salesforce", grantedScopes: ["read"] });
    const { body } = await step(deps, runId, "configuration", {
      config: { ...VALID_CONFIG, agents: ["founder-twin"] },
    });
    expect(body.run.failure!.code).toBe("configuration_agents_not_authorized");
  });
});

describe("activation run — rollback", () => {
  it("reverses completed steps in reverse order and records evidence", async () => {
    const { deps, state } = harness();
    const { runId } = await startRun(deps);
    await advanceToConfiguration(deps, runId);

    const res = await call(deps, OWNER, `/api/v1/activation/runs/${runId}/rollback`, {
      method: "POST",
    });
    const body = (await res.json()) as RunResponse;
    expect(res.status).toBe(200);
    expect(body.run.status).toBe("rolled_back");
    expect(body.run.completedAt).toBe("2026-11-05T00:00:00.000Z");

    // The view stays in step order; the rollback itself ran in reverse.
    const rolledBack = body.run.steps.filter((s) => s.status === "rolled_back");
    expect(rolledBack.map((s) => s.stepId)).toEqual(["discovery", "consent", "configuration"]);

    const rollbackEvidence = state.evidence.filter((e) => e.kind === "rollback");
    expect(rollbackEvidence).toHaveLength(3);
    expect(rollbackEvidence.map((e) => e.step_id)).toEqual([
      "configuration",
      "consent",
      "discovery",
    ]);
    expect(state.evidence.some((e) => e.kind === "rollback_invalidation")).toBe(true);

    // The versioned configuration is append-only: rollback supersedes intent,
    // it does not delete the record.
    expect(state.activations).toHaveLength(1);
  });

  it("refuses a second rollback", async () => {
    const { deps } = harness();
    const { runId } = await startRun(deps);
    await call(deps, OWNER, `/api/v1/activation/runs/${runId}/rollback`, { method: "POST" });
    const second = await call(deps, OWNER, `/api/v1/activation/runs/${runId}/rollback`, {
      method: "POST",
    });
    expect(second.status).toBe(409);
  });
});

describe("activation run — step model", () => {
  it("declares the seven steps in order", () => {
    expect([...ACTIVATION_STEP_IDS]).toEqual([
      "discovery",
      "consent",
      "configuration",
      "binding",
      "hydration",
      "projection",
      "verification",
    ]);
  });

  it("creates every step pending and starts on discovery", async () => {
    const { deps } = harness();
    const { res, runId } = await startRun(deps);
    expect(res.status).toBe(201);
    const detail = await call(deps, OWNER, `/api/v1/activation/runs/${runId}`);
    const body = (await detail.json()) as RunResponse;
    expect(body.run.steps).toHaveLength(7);
    expect(body.run.steps.every((s) => s.status === "pending")).toBe(true);
    expect(body.run.currentStep).toBe("discovery");
    expect(body.run.nextAction).toMatchObject({ kind: "execute", stepId: "discovery" });
  });

  it("rejects an unknown source kind", async () => {
    const { deps } = harness();
    const res = await call(deps, OWNER, "/api/v1/activation/runs", {
      method: "POST",
      body: { sourceKind: "telepathy", sourceRef: "x" },
    });
    expect(res.status).toBe(422);
  });
});
