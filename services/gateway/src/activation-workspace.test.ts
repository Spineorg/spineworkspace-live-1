import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PipelineQueueMessage } from "@spineworkspace/types";
import { RecordingKv } from "../../conformance/src/lib/chain-harness";
import pipeline from "../../pipeline/src/index";
import { CanonicalSpineWriter } from "../../pipeline/src/canonical/canonical-writer";
import * as canonicalSql from "../../pipeline/src/canonical/sql-client";
import { readActivationHydrationCoverage } from "./activation-hydration";
import { handleOnboardingActivation } from "./onboarding-activation";
import {
  handleActivationRunRequest,
  type ActivationRunDeps,
  type ActivationRunScope,
  type ActivationRunView,
} from "./activation-run";

const BASE = "/api/v1/activation/runs";
const source = {
  id: "connection-hubspot-fixture",
  name: "HubSpot fixture",
  kind: "connector",
  via: "marketplace-installation",
  authorization: "authorized" as const,
  health: "healthy" as const,
  capabilityIds: ["crm.account.read"],
  grantedScopes: ["crm.objects.companies.read"],
  grantIds: ["grant-current"],
};
const admin = { tenantId: "tenant-a", actorId: "admin-a", membershipRole: "admin" };
const databases: DatabaseSync[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.close());
  vi.restoreAllMocks();
});

function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  for (const file of [
    "0012_workspace_activations.sql",
    "0013_activation_runs.sql",
    "0016_activation_step_fences.sql",
  ]) {
    raw.exec(
      readFileSync(new NodeURL(`../../tenants/migrations/${file}`, import.meta.url), "utf8")
    );
  }
  let workspace = "workspace-a";
  let currentSource: typeof source | null = source;
  let coverageObservedAt: string | null = null;
  let coverageDomain = "customer";
  let time = "2026-11-09T08:01:00.000Z";
  let afterWrite: (() => Promise<void>) | undefined;
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: SQLInputValue[]) {
          const stmt = raw.prepare(sql);
          const numbered = [...sql.matchAll(/\?(\d+)/g)];
          const named =
            numbered.length > 0
              ? Object.fromEntries(numbered.map(([key, index]) => [key, args[Number(index) - 1]]))
              : null;
          const execute = () => {
            const result = named ? stmt.run(named) : stmt.run(...args);
            return { success: true, meta: { changes: Number(result.changes) } };
          };
          return {
            first: async () => (named ? stmt.get(named) : stmt.get(...args)) ?? null,
            all: async () => ({ results: named ? stmt.all(named) : stmt.all(...args) }),
            run: async () => {
              const result = execute();
              await afterWrite?.();
              return result;
            },
            execute,
          };
        },
      };
    },
    async batch(statements: { execute: () => unknown }[]) {
      raw.exec("BEGIN");
      let results: unknown[];
      try {
        results = statements.map((statement) => statement.execute());
        raw.exec("COMMIT");
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
      await afterWrite?.();
      return results;
    },
  } as unknown as NonNullable<ActivationRunDeps["db"]>;
  const deps = {
    db,
    resolveWorkspaceId: async () => workspace,
    loadWorkRole: async () => null,
    discoverSources: async () =>
      currentSource ? [{ ...currentSource, health: "active" as const }] : [],
    listConnectionSources: async () => (currentSource ? [currentSource] : []),
    readConnectionSource: async (
      _tenant: string,
      _workspace: string,
      _actor: string,
      id: string
    ) => (currentSource?.id === id ? currentSource : null),
    readHydrationCoverage: async () => {
      if (!coverageObservedAt) throw new Error("coverage owner unavailable");
      return {
        domains: [
          {
            domain: coverageDomain,
            requirement: "required" as const,
            sourceIds: [source.id],
            freshnessAt: coverageObservedAt,
            contextHash: "fixture-context",
            expiresAt: new Date(Date.parse(coverageObservedAt) + 86400_000).toISOString(),
            confidence: null,
          },
        ],
        freshnessWindowSeconds: 86400,
      };
    },
    readPersistedActivation: async (tenantId: string, workspaceId: string) => {
      const row = raw
        .prepare(
          "SELECT version, content_hash FROM workspace_activations WHERE tenant_id = ? AND workspace_id = ? ORDER BY version DESC LIMIT 1"
        )
        .get(tenantId, workspaceId) as { version: number; content_hash: string } | undefined;
      return row ? { version: row.version, contentHash: row.content_hash } : null;
    },
    invalidateProjections: async () => ({ ok: true as const, keys: ["customer"] }),
    now: () => time,
  };
  const call = (
    path = BASE,
    body?: unknown,
    scope: ActivationRunScope = admin,
    expectedWorkspace?: string
  ) =>
    handleActivationRunRequest(
      new Request(`https://gateway.fixture${path}`, {
        method: body === undefined ? "GET" : "POST",
        headers: expectedWorkspace ? { "x-expected-workspace-id": expectedWorkspace } : {},
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      scope,
      deps,
      "https://platform.fixture"
    );
  const start = (overrides: Record<string, unknown> = {}) =>
    call(BASE, {
      sourceKind: "connection",
      sourceRef: source.id,
      operationId: "98512c90-c19a-45e8-bda2-c88e3045ef11",
      ...overrides,
    });
  const step = (run: ActivationRunView, name: string, body: Record<string, unknown> = {}) =>
    call(`${BASE}/${run.runId}/steps/${name}`, {
      expectedAttempt: run.steps.find((entry) => entry.stepId === name)?.attempt ?? 0,
      ...body,
    });
  const activation = (body?: unknown, scope: ActivationRunScope = admin) =>
    handleOnboardingActivation(
      new Request("https://gateway.fixture/api/v1/onboarding/activation", {
        method: body === undefined ? "GET" : "POST",
        body: body === undefined ? undefined : JSON.stringify(body),
      }),
      scope,
      deps,
      "https://platform.fixture"
    );
  return {
    call,
    start,
    step,
    activation,
    raw,
    db,
    deps,
    afterWrite: (observer?: () => Promise<void>) => {
      afterWrite = observer;
    },
    allowCoverage: (domain = "customer") => {
      coverageObservedAt = time;
      coverageDomain = domain;
    },
    setTime: (value: string) => {
      time = value;
    },
    selectWorkspace: (value: string) => {
      workspace = value;
    },
    revoke: () => {
      currentSource = null;
    },
    renewGrant: () => {
      currentSource = { ...source, grantIds: ["grant-renewed"] };
    },
  };
}

const config = {
  governancePosture: "standard",
  projectionDepth: "standard",
  agents: ["spine-twin"],
  memory: {
    personalMemory: true,
    workingMemoryRetentionDays: 7,
    organizationalPromotion: { mode: "review_required", approver: "reviewer" },
  },
};

async function runFrom(response: Response, status = 200): Promise<ActivationRunView> {
  const body = (await response.json()) as { run: ActivationRunView };
  expect(response.status, JSON.stringify(body)).toBe(status);
  return body.run;
}

describe("workspace activation against the durable owner", () => {
  it("keeps pending and blocked candidates out of active readiness, including idempotent saves", async () => {
    const f = fixture();
    let run = await runFrom(await f.start(), 201);
    run = await runFrom(await f.step(run, "discovery"));
    run = await runFrom(await f.step(run, "consent", { confirm: true }));
    run = await runFrom(await f.step(run, "configuration", { config }));
    expect(await (await f.activation()).json()).toMatchObject({
      record: {
        status: "configured",
        version: 1,
        contentHash: run.planHash,
        config: { ...config, agents: expect.arrayContaining(config.agents) },
      },
    });
    const saved = await f.activation({ config });
    expect(saved.status).toBe(409);
    expect(await saved.json()).toMatchObject({
      error: "activation_verification_required",
      idempotent: true,
      record: { status: "configured", version: 1 },
    });
    f.revoke();
    run = await runFrom(await f.step(run, "binding"), 409);
    expect(run.status).toBe("blocked");
    expect(await (await f.activation()).json()).toMatchObject({ record: { status: "configured" } });
    expect((await f.activation(undefined, { ...admin, tenantId: "tenant-b" })).status).toBe(404);
    f.selectWorkspace("workspace-b");
    expect((await f.activation()).status).toBe(404);
  });

  it("retains the last verified configuration while a replacement is pending, fails and rolls back", async () => {
    const f = fixture();
    let ready = await runFrom(await f.start(), 201);
    ready = await runFrom(await f.step(ready, "discovery"));
    ready = await runFrom(await f.step(ready, "consent", { confirm: true }));
    ready = await runFrom(await f.step(ready, "configuration", { config }));
    f.allowCoverage();
    for (const name of ["binding", "hydration", "projection", "verification"]) {
      ready = await runFrom(await f.step(ready, name));
    }
    expect(ready.status).toBe("ready");
    expect(await (await f.activation()).json()).toMatchObject({
      record: { status: "active", version: 1 },
    });

    let candidate = await runFrom(await f.start({ sourceKind: "host" }), 201);
    candidate = await runFrom(await f.step(candidate, "discovery"));
    candidate = await runFrom(
      await f.step(candidate, "consent", {
        sourceId: source.id,
        grantedScopes: source.grantedScopes,
      })
    );
    candidate = await runFrom(
      await f.step(candidate, "configuration", { config: { ...config, projectionDepth: "deep" } })
    );
    const retained = {
      record: { status: "active", version: 1, contentHash: ready.planHash },
      candidate: {
        status: "configured",
        version: 2,
        contentHash: candidate.planHash,
        config: { projectionDepth: "deep" },
      },
    };
    expect(await (await f.activation()).json()).toMatchObject(retained);
    // A disappeared source fails binding without changing the active record.
    f.revoke();
    candidate = await runFrom(await f.step(candidate, "binding"), 409);
    expect(candidate.status).toBe("failed");
    expect(await (await f.activation()).json()).toMatchObject(retained);
    candidate = await runFrom(await f.call(`${BASE}/${candidate.runId}/rollback`, {}));
    expect(candidate.status).toBe("rolled_back");
    expect(await (await f.activation()).json()).toMatchObject(retained);
  });

  it("keeps a legacy active configuration active when a run reuses it", async () => {
    const f = fixture();
    expect((await f.activation({ config })).status).toBe(201);
    let run = await runFrom(await f.start(), 201);
    run = await runFrom(await f.step(run, "discovery"));
    run = await runFrom(await f.step(run, "consent", { confirm: true }));
    run = await runFrom(await f.step(run, "configuration", { config }));
    expect(run.configVersion).toBe(1);
    expect(await (await f.activation()).json()).toMatchObject({
      record: { status: "active", version: 1 },
    });
  });

  it.each(["connection", "host"])(
    "keeps a failed %s configuration close atomic and retryable",
    async (sourceKind) => {
      const f = fixture();
      let run = await runFrom(await f.start({ sourceKind }), 201);
      run = await runFrom(await f.step(run, "discovery"));
      run = await runFrom(
        await f.step(
          run,
          "consent",
          sourceKind === "connection"
            ? { confirm: true }
            : { sourceId: source.id, grantedScopes: source.grantedScopes }
        )
      );
      f.raw
        .exec(`CREATE TRIGGER fail_configuration_evidence BEFORE INSERT ON platform_activation_evidence
      WHEN NEW.kind = 'configuration' BEGIN SELECT RAISE(ABORT, 'fixture close failure'); END`);
      expect((await f.step(run, "configuration", { config })).status).toBe(503);
      expect(
        f.raw.prepare("SELECT COUNT(*) AS total FROM workspace_activations").get()
      ).toMatchObject({ total: 0 });
      expect((await f.activation()).status).toBe(404);
      expect(
        f.raw
          .prepare("SELECT config_version FROM platform_activation_runs WHERE run_id = ?")
          .get(run.runId)
      ).toMatchObject({ config_version: null });
      run = await runFrom(await f.call(`${BASE}/${run.runId}`));
      expect(run.status).toBe("failed");
      f.raw.exec("DROP TRIGGER fail_configuration_evidence");
      const retried = await runFrom(await f.step(run, "configuration", { config }));
      expect(retried.runId).toBe(run.runId);
      expect(retried.currentStep).toBe("binding");
      expect(await (await f.activation()).json()).toMatchObject({
        record: { status: "configured", version: 1 },
      });
    }
  );

  it("cannot overwrite a concurrent successful retry after releasing a failed configuration claim", async () => {
    const f = fixture();
    let run = await runFrom(await f.start(), 201);
    run = await runFrom(await f.step(run, "discovery"));
    run = await runFrom(await f.step(run, "consent", { confirm: true }));
    f.raw
      .exec(`CREATE TRIGGER fail_configuration_evidence BEFORE INSERT ON platform_activation_evidence
      WHEN NEW.kind = 'configuration' BEGIN SELECT RAISE(ABORT, 'fixture close failure'); END`);

    let retryCompleted = false;
    // Another request retries at the first committed boundary that releases
    // the claim. It cannot see intermediate statements inside a D1 batch.
    f.afterWrite(async () => {
      const step = f.raw
        .prepare(
          "SELECT status FROM platform_activation_steps WHERE run_id = ? AND step_id = 'configuration'"
        )
        .get(run.runId);
      if (step?.status !== "failed") return;
      f.afterWrite();
      f.raw.exec("DROP TRIGGER fail_configuration_evidence");
      const failed = await runFrom(await f.call(`${BASE}/${run.runId}`));
      const retried = await runFrom(await f.step(failed, "configuration", { config }));
      expect(retried.currentStep).toBe("binding");
      retryCompleted = true;
    });

    expect((await f.step(run, "configuration", { config })).status).toBe(503);
    expect(retryCompleted).toBe(true);
    const persisted = await runFrom(await f.call(`${BASE}/${run.runId}`));
    expect(persisted.status).toBe("in_progress");
    expect(persisted.currentStep).toBe("binding");
    expect(persisted.failure).toBeNull();
    expect(persisted.steps.find((step) => step.stepId === "configuration")).toMatchObject({
      status: "succeeded",
      attempt: 2,
    });
  });

  it.each([
    ["discovery", "discovered_source"],
    ["consent", "consent"],
    ["binding", "binding"],
    ["hydration", "coverage_evaluation"],
    ["projection", "projection_invalidation"],
    ["verification", "readback"],
  ])(
    "resumes the same run after a failed %s evidence close without replacing the active configuration",
    async (stepId, evidenceKind) => {
      const f = fixture();
      const sequence = [
        "discovery",
        "consent",
        "configuration",
        "binding",
        "hydration",
        "projection",
        "verification",
      ];
      const input = (step: string, replacement = false) =>
        step === "consent"
          ? { confirm: true }
          : step === "configuration"
            ? { config: replacement ? { ...config, projectionDepth: "deep" } : config }
            : {};
      f.allowCoverage();
      let active = await runFrom(await f.start(), 201);
      for (const step of sequence) active = await runFrom(await f.step(active, step, input(step)));
      let run = await runFrom(
        await f.start({ operationId: "98512c90-c19a-45e8-bda2-c88e3045ef12" }),
        201
      );
      for (const step of sequence.slice(0, sequence.indexOf(stepId))) {
        run = await runFrom(await f.step(run, step, input(step, true)));
      }
      const beforeFailure = run;
      f.raw.exec(`CREATE TRIGGER fail_step_evidence BEFORE INSERT ON platform_activation_evidence
      WHEN NEW.kind = '${evidenceKind}' BEGIN SELECT RAISE(ABORT, 'fixture close failure'); END`);
      expect((await f.step(run, stepId, input(stepId, true))).status).toBe(503);
      run = await runFrom(await f.call(`${BASE}/${run.runId}`));
      expect(run.status).toBe("failed");
      expect(run.steps.find((step) => step.stepId === stepId)).toMatchObject({
        status: "failed",
        attempt: 1,
      });
      expect(await (await f.activation()).json()).toMatchObject({
        record: { status: "active", version: 1, contentHash: active.planHash },
      });
      f.selectWorkspace("workspace-b");
      expect((await f.call(`${BASE}/${run.runId}/resume`, {})).status).toBe(404);
      f.selectWorkspace("workspace-a");
      f.raw.exec("DROP TRIGGER fail_step_evidence");
      expect((await f.step(beforeFailure, stepId, input(stepId, true))).status).toBe(409);
      run = await runFrom(await f.call(`${BASE}/${run.runId}/resume`, {}));
      for (const step of sequence.slice(sequence.indexOf(stepId))) {
        run = await runFrom(await f.step(run, step, input(step, true)));
      }
      expect(run).toMatchObject({ runId: beforeFailure.runId, status: "ready", configVersion: 2 });
      expect(run.steps.find((step) => step.stepId === stepId)).toMatchObject({
        status: "succeeded",
        attempt: 2,
      });
    }
  );

  it.each(["discovery", "configuration", "verification"])(
    "does not reopen committed %s when the close acknowledgement is lost",
    async (stepId) => {
      const f = fixture();
      const sequence = [
        "discovery",
        "consent",
        "configuration",
        "binding",
        "hydration",
        "projection",
        "verification",
      ];
      let run = await runFrom(await f.start(), 201);
      f.allowCoverage();
      for (const step of sequence.slice(0, sequence.indexOf(stepId))) {
        run = await runFrom(
          await f.step(
            run,
            step,
            step === "consent" ? { confirm: true } : step === "configuration" ? { config } : {}
          )
        );
      }
      f.afterWrite(async () => {
        const step = f.raw
          .prepare("SELECT status FROM platform_activation_steps WHERE run_id = ? AND step_id = ?")
          .get(run.runId, stepId);
        if (step?.status !== "succeeded") return;
        f.afterWrite();
        throw new Error("fixture acknowledgement lost after commit");
      });
      expect((await f.step(run, stepId, stepId === "configuration" ? { config } : {})).status).toBe(
        503
      );
      const persisted = await runFrom(await f.call(`${BASE}/${run.runId}`));
      expect(persisted).toMatchObject({
        status: stepId === "verification" ? "ready" : "in_progress",
        currentStep: sequence[sequence.indexOf(stepId) + 1] ?? "verification",
        failure: null,
      });
      expect(persisted.steps.find((step) => step.stepId === stepId)).toMatchObject({
        status: "succeeded",
        attempt: 1,
      });
    }
  );

  it("persists one run per start operation and hides it from another workspace in the same tenant", async () => {
    const f = fixture();
    const [first, second] = await Promise.all([f.start(), f.start()]);
    expect([first.status, second.status].sort()).toEqual([200, 201]);
    const runs = await Promise.all([runFrom(first, first.status), runFrom(second, second.status)]);
    expect(runs[0]?.runId).toBe(runs[1]?.runId);
    expect(runs[0]?.steps).toHaveLength(7);
    f.selectWorkspace("workspace-b");
    expect((await f.call(`${BASE}/${runs[0]?.runId}`)).status).toBe(404);
    expect(await (await f.call()).json()).toEqual({ runs: [] });
    expect((await f.call(BASE, undefined, admin, "workspace-a")).status).toBe(409);
  });

  it("only verifies after an independent config readback and current fixture coverage", async () => {
    const f = fixture();
    let run = await runFrom(await f.start(), 201);
    const double = await Promise.all([f.step(run, "discovery"), f.step(run, "discovery")]);
    expect(double.map((response) => response.status).sort()).toEqual([200, 409]);
    run = await runFrom(double.find((response) => response.ok)!);
    expect(
      (await f.step(run, "consent", { confirm: true, grantedScopes: ["forged"] })).status
    ).toBe(422);
    run = await runFrom(await f.step(run, "consent", { confirm: true }));
    const recorded = run.steps.find((entry) => entry.stepId === "consent");
    expect(recorded?.evidence[0]?.payload.grantedScopes).toEqual(source.grantedScopes);
    run = await runFrom(await f.step(run, "configuration", { config }));
    expect(run.status).toBe("in_progress");
    run = await runFrom(await f.step(run, "binding"));
    run = await runFrom(await f.step(run, "hydration"), 409);
    expect(run.failure?.code).toBe("hydration_coverage_unavailable");
    run = await runFrom(await f.call(`${BASE}/${run.runId}/resume`, {}));
    f.allowCoverage();
    for (const name of ["hydration", "projection", "verification"])
      run = await runFrom(await f.step(run, name));
    expect(run.status).toBe("ready");
    const persisted = await runFrom(await f.call(`${BASE}/${run.runId}`));
    expect(persisted.planHash).toBe(run.planHash);
    expect(persisted.steps.at(-1)?.evidence[0]?.payload.matchesPlan).toBe(true);
  });

  it("resumes the same activation when independent readback finds changed coverage", async () => {
    const f = fixture();
    let run = await runFrom(await f.start(), 201);
    const id = run.runId;
    run = await runFrom(await f.step(run, "discovery"));
    run = await runFrom(await f.step(run, "consent", { confirm: true }));
    run = await runFrom(await f.step(run, "configuration", { config }));
    f.allowCoverage();
    for (const name of ["binding", "hydration", "projection"])
      run = await runFrom(await f.step(run, name));
    f.setTime("2026-11-09T08:03:00.000Z");
    f.allowCoverage();
    run = await runFrom(await f.step(run, "verification"));
    expect(run.status).toBe("partial");
    expect(run.coverage).toBeNull();
    expect(run.nextAction.stepId).toBe("hydration");
    for (const name of ["hydration", "projection", "verification"])
      run = await runFrom(await f.step(run, name));
    expect(run.runId).toBe(id);
    expect(run.status).toBe("ready");
    expect(run.steps.at(-1)?.evidence).toContainEqual(
      expect.objectContaining({
        source: "hydration_coverage_owner",
        payload: expect.objectContaining({ matchesPlan: true }),
      })
    );
  });

  it("replaces lapsed coverage with the owner's current set before verification", async () => {
    const f = fixture();
    let run = await runFrom(await f.start(), 201);
    run = await runFrom(await f.step(run, "discovery"));
    run = await runFrom(await f.step(run, "consent", { confirm: true }));
    run = await runFrom(await f.step(run, "configuration", { config }));
    f.allowCoverage();
    for (const name of ["binding", "hydration", "projection", "verification"])
      run = await runFrom(await f.step(run, name));
    expect(run.coverage?.domains.map((entry) => entry.domain)).toEqual(["customer"]);
    f.setTime("2026-11-11T08:01:00.000Z");
    run = await runFrom(await f.call(`${BASE}/${run.runId}`));
    expect(run.status).toBe("partial");
    f.allowCoverage("support");
    for (const name of ["hydration", "projection", "verification"])
      run = await runFrom(await f.step(run, name));
    expect(run.coverage?.domains.map((entry) => entry.domain)).toEqual(["support"]);
    expect(run.status).toBe("ready");
  });

  it("does not let stale discovery consent for a revoked source", async () => {
    const f = fixture();
    let run = await runFrom(await f.start(), 201);
    run = await runFrom(await f.step(run, "discovery"));
    f.revoke();
    run = await runFrom(await f.step(run, "consent", { confirm: true }), 409);
    expect(run.status).toBe("blocked");
    expect(run.failure?.code).toBe("activation_connection_unavailable");
  });

  it("requires reviewing the current grants before recording consent", async () => {
    const f = fixture();
    let run = await runFrom(await f.start(), 201);
    run = await runFrom(await f.step(run, "discovery"));
    expect(run.steps[0]?.evidence[0]?.payload.grantedScopes).toEqual(source.grantedScopes);
    f.renewGrant();
    run = await runFrom(await f.step(run, "consent", { confirm: true }), 409);
    expect(run.failure?.code).toBe("activation_connection_grants_changed");
  });

  it("does not write activation settings after the owner revokes a consented connection", async () => {
    const f = fixture();
    let run = await runFrom(await f.start(), 201);
    run = await runFrom(await f.step(run, "discovery"));
    run = await runFrom(await f.step(run, "consent", { confirm: true }));
    f.revoke();
    run = await runFrom(await f.step(run, "configuration", { config }), 409);
    expect(run.failure?.code).toBe("activation_connection_unavailable");
    expect(run.configVersion).toBeNull();
  });

  it("denies a member or host attempting to start a run", async () => {
    const f = fixture();
    for (const membershipRole of ["member", "host"]) {
      expect((await f.call(BASE, {}, { ...admin, membershipRole })).status).toBe(403);
    }
  });
});

it("reads only authenticated, current-scope evidence for a persisted company", async () => {
  const f = fixture();
  // This test owns D1 hydration readback; the canonical PostgreSQL transaction is
  // exercised separately by Pipeline's real database tests. Supply its explicit receipt here.
  vi.spyOn(canonicalSql, "createCanonicalSql").mockResolvedValue(
    Object.assign(async () => [], { transaction: async () => [] })
  );
  vi.spyOn(CanonicalSpineWriter.prototype, "write").mockImplementation(async (record, options) => {
    if (!options?.inputEvent) throw new Error("fixture_admission_receipt_required");
    return {
      success: true,
      canonical_id: record.id,
      entity_type: record.type,
      version: 1,
      relationships_created: 0,
      neon_written: true,
      d1_written: false,
      input_event_id: options.inputEvent.id,
      input_event_replayed: false,
      canonical_committed_at: new Date().toISOString(),
      canonical_data: typeof record.data === "string" ? JSON.parse(record.data) : record.data,
      canonical_hydration: record.workspace_hydration,
      intake_receipt_verified: true,
    };
  });
  const migration = (file: string) =>
    readFileSync(new NodeURL(`../../../${file}`, import.meta.url), "utf8");
  for (const path of [
    "sql-migrations/d1/017_tenant_connections_single_home.sql",
    "sql-migrations/d1/014_connection_binding_authorization_status.sql",
    "services/pipeline/migrations/0003_entity_spine.sql",
    "services/pipeline/migrations/0013_domain_data_tenant_id.sql",
    "services/pipeline/migrations/0016_workspace_hydration_evidence.sql",
    "services/pipeline/migrations/0017_pipeline_console.sql",
    "services/pipeline/migrations/0018_canonical_cache_handoffs.sql",
  ])
    f.raw.exec(migration(path));
  const tenantId = "tenant-a";
  const workspaceId = "workspace-a";
  const bindingId = `nango:hubspot:${tenantId}`;
  const record = {
    tenantId,
    id: "hubspot:account:tenant-a:42",
    sourceId: "42",
    observedAt: new Date().toISOString(),
  };
  const revision = new Date(Date.parse(record.observedAt) - 1000).toISOString();
  f.raw
    .prepare(
      `INSERT INTO tenant_connections
    (id, tenant_id, workspace_id, connector_id, connection_type, provider, granted_scopes, status,
     authorization_status, last_checked_at, created_at, updated_at)
    VALUES (?, ?, ?, 'hubspot', 'oauth2', 'hubspot', '["crm.objects.companies.read"]',
            'healthy', 'active', ?, ?, ?)`
    )
    .run(bindingId, tenantId, workspaceId, revision, revision, revision);

  const secret = "fixture-shared-secret";
  const fetcher = {
    fetch: (request: Request) =>
      pipeline.fetch(
        request,
        {
          CACHE_DB: f.db,
          SERVICE_SECRET: secret,
        } as Parameters<typeof pipeline.fetch>[1],
        {} as ExecutionContext
      ),
  } as Fetcher;
  const connection = { ...source, hydrationBinding: { id: bindingId, confirmedAt: revision } };
  const args = { tenantId, workspaceId, sourceId: source.id, connection };
  const read = async (scope = args) =>
    (await readActivationHydrationCoverage(fetcher, secret, scope)).domains[0];
  await expect(readActivationHydrationCoverage(fetcher, "wrong-secret", args)).rejects.toThrow(
    "hydration_coverage_source_unavailable"
  );
  const messages: PipelineQueueMessage[] = [
    {
      message_version: 1,
      stage: "analyze",
      source: "hubspot",
      source_type: "connector_sync",
      tenant_id: tenantId,
      payload: {
        _entity_type: "account",
        _source_id: record.sourceId,
        _tenant_id: tenantId,
        source_id: record.sourceId,
        name: "Fixture company",
        data: { domain: "fixture.example" },
      },
      metadata: {
        trace_id: "workspace-hydration",
        attempt: 0,
        received_at: record.observedAt,
        extracted_at: record.observedAt,
        workspace_hydration: { workspaceId, bindingId, bindingRevision: revision },
      },
    },
  ];
  expect((await read())?.contextHash).toBeNull();
  const ack = vi.fn();
  const retry = vi.fn();
  const env = {
    DATABASE_URL: "postgres://fixture.invalid/canonical",
    CACHE_DB: f.db,
    CACHE: new RecordingKv(),
    PIPELINE_QUEUE: {
      async send(message: PipelineQueueMessage) {
        messages.push(message);
      },
    },
    INTELLIGENCE_QUEUE: { async send() {} },
    ACCELERATOR_QUEUE: { async send() {} },
    ENABLE_SIGNALS: "false",
  } as unknown as Parameters<typeof pipeline.queue>[1];
  for (let stage = 0; stage < 8 && messages.length; stage++) {
    const body = messages.shift()!;
    await pipeline.queue(
      {
        queue: "pipeline-process",
        metadata: { metrics: { backlogCount: 0, backlogBytes: 0 } },
        messages: [
          { id: body.metadata.trace_id, timestamp: new Date(), attempts: 1, body, ack, retry },
        ],
        ackAll: ack,
        retryAll: retry,
      },
      env
    );
  }
  expect(ack).toHaveBeenCalledTimes(8);
  expect(retry).not.toHaveBeenCalled();
  expect(await read()).toMatchObject({
    domain: "account",
    freshnessAt: record.observedAt,
    contextHash: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  expect((await read({ ...args, workspaceId: "different-workspace" }))?.contextHash).toBeNull();
  expect(
    (
      await read({
        ...args,
        connection: {
          ...connection,
          hydrationBinding: { id: bindingId, confirmedAt: "2099-01-01T00:00:00.000Z" },
        },
      })
    )?.contextHash
  ).toBeNull();
  const saved = f.raw.prepare("SELECT data FROM grow_data WHERE id = ?").get(record.id);
  expect(saved?.data).toEqual(expect.stringContaining("fixture.example"));
  f.raw.prepare("UPDATE grow_data SET data = '{}' WHERE id = ?").run(record.id);
  expect((await read())?.contextHash).toBeNull();
  f.raw.prepare("UPDATE grow_data SET data = ? WHERE id = ?").run(saved?.data ?? null, record.id);
  f.raw
    .prepare("UPDATE tenant_connections SET authorization_status = 'revoked' WHERE id = ?")
    .run(bindingId);
  expect((await read())?.contextHash).toBeNull();
  f.raw
    .prepare(
      "UPDATE tenant_connections SET authorization_status = 'active', last_checked_at = ? WHERE id = ?"
    )
    .run(new Date().toISOString(), bindingId);
  expect((await read())?.contextHash).toBeNull();
});

it("recovers the same expired safe step but will not release a live claim", async () => {
  const f = fixture();
  let run = await runFrom(await f.start(), 201);
  f.raw
    .prepare(
      "UPDATE platform_activation_steps SET status='in_progress',attempt=1,started_at=? WHERE run_id=? AND step_id='discovery'"
    )
    .run("2026-11-09T08:01:00.000Z", run.runId);
  expect((await f.call(`${BASE}/${run.runId}/resume`, {})).status).toBe(409);
  f.setTime("2026-11-09T08:06:00.000Z");
  run = await runFrom(await f.call(`${BASE}/${run.runId}/resume`, {}));
  expect(run.steps[0]).toMatchObject({ status: "failed", attempt: 1 });
  const resumed = await runFrom(await f.step(run, "discovery"));
  expect(resumed).toMatchObject({ runId: run.runId, currentStep: "consent" });
  expect(resumed.steps[0]).toMatchObject({ status: "succeeded", attempt: 2 });
});
it("fences a late hydration worker so it cannot overwrite a retried coverage result", async () => {
  const f = fixture();
  f.allowCoverage();
  let run = await runFrom(await f.start(), 201);
  for (const step of ["discovery", "consent", "configuration", "binding"])
    run = await runFrom(
      await f.step(
        run,
        step,
        step === "consent" ? { confirm: true } : step === "configuration" ? { config } : {}
      )
    );
  const original = f.deps.readHydrationCoverage;
  let release: ((value: Awaited<ReturnType<typeof original>>) => void) | undefined;
  let entered: (() => void) | undefined;
  const waiting = new Promise<void>((resolve) => {
    entered = resolve;
  });
  f.deps.readHydrationCoverage = async () => {
    entered?.();
    return new Promise((resolve) => {
      release = resolve;
    });
  };
  const first = f.step(run, "hydration");
  await waiting;
  const staleReport = await original();
  staleReport.domains[0].contextHash = "stale-worker-context";
  f.setTime("2026-11-09T08:07:00.000Z");
  f.deps.readHydrationCoverage = original;
  let resumed = await runFrom(await f.call(`${BASE}/${run.runId}/resume`, {}));
  resumed = await runFrom(await f.step(resumed, "hydration"));
  expect(resumed.steps.find((step) => step.stepId === "hydration")).toMatchObject({
    status: "succeeded",
    attempt: 2,
  });
  release?.(staleReport);
  expect((await first).status).toBe(503);
  expect(
    f.raw.prepare("SELECT context_hash FROM platform_hydration_plans WHERE run_id=?").get(run.runId)
  ).toEqual({ context_hash: "fixture-context" });
  const current = await runFrom(await f.call(`${BASE}/${run.runId}`));
  expect(current.currentStep).toBe("projection");
  expect(current.steps.find((step) => step.stepId === "hydration")).toMatchObject({
    status: "succeeded",
    attempt: 2,
  });
  expect(
    f.raw
      .prepare(
        "SELECT attempt FROM platform_activation_step_commits WHERE run_id=? AND step_id='hydration'"
      )
      .all(run.runId)
  ).toEqual([{ attempt: 2 }]);
});
it("does not grant interrupted-claim recovery to a member or another workspace", async () => {
  const f = fixture();
  const run = await runFrom(await f.start(), 201);
  f.raw
    .prepare(
      "UPDATE platform_activation_steps SET status='in_progress',attempt=1,started_at='2020-01-01' WHERE run_id=? AND step_id='discovery'"
    )
    .run(run.runId);
  expect(
    (await f.call(`${BASE}/${run.runId}/resume`, {}, { ...admin, membershipRole: "member" })).status
  ).toBe(403);
  f.selectWorkspace("workspace-b");
  expect((await f.call(`${BASE}/${run.runId}/resume`, {})).status).toBe(404);
  expect(
    f.raw
      .prepare(
        "SELECT status FROM platform_activation_steps WHERE run_id=? AND step_id='discovery'"
      )
      .get(run.runId)
  ).toEqual({ status: "in_progress" });
});
