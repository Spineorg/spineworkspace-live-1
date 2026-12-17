/**
 * spine.proof.echo — governed Workbench canary (no external provider mutation).
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("./lib/nango-client", () => ({
  createNangoClient: vi.fn(),
}));

import { routeWorkbenchCapabilityRequest, __test__ } from "./workbench-capabilities";
import {
  activateRuntimeBindings,
  BOOTSTRAP_WORKBENCH_RUNTIME_WIRING,
  compileRuntimeWiring,
  resolveRuntimeBindings,
} from "./runtime-wiring";
import governApp from "../../govern/src/index";
import hermesWorker from "../../hermes/src/index";
import connectorApp from "../../connector/src/routes/capability";
import {
  APPROVAL_SIGNING_SECRET,
  ChainDb,
  executionContext,
  ProviderTransport,
  RecordingKv,
  RecordingQueue,
  SPINE_PROOF_CONNECTION,
  SERVICE_SECRET,
} from "../../conformance/src/lib/chain-harness";
import {
  promoteExecutionOutcome,
  type PromotionEnv,
} from "../../pipeline/src/promotion/execution-outcome";

const TENANT = "tenant-a";
const WORKSPACE = "wsp_revenue";
const ACTOR = "user-a";
const PROOF_ANCHOR = "proof-entity-live-canary";

function manifestVersion(): string {
  return activateRuntimeBindings(
    resolveRuntimeBindings(compileRuntimeWiring(BOOTSTRAP_WORKBENCH_RUNTIME_WIRING), [
      { providerConfigKey: "spine-proof", connectionId: "tenant-a:spine-proof", status: "active" },
    ])
  ).manifestVersion;
}

function workbenchDb(parameters: string) {
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (..._binds: unknown[]) => ({
        all: vi.fn(async () => {
          if (sql.includes("FROM tenant_integrations")) {
            return {
              results: [
                {
                  provider_config_key: "spine-proof",
                  nango_connection_id: "tenant-a:spine-proof",
                  status: "active",
                  metadata: "{}",
                },
              ],
            };
          }
          if (sql.includes("FROM action_audit")) {
            return { results: [] };
          }
          return { results: [] };
        }),
        first: vi.fn(async () => {
            if (sql.includes("SELECT m.role,m.metadata FROM tenant_users")) return { role: "manager", metadata: "{}" };
          if (sql.includes("FROM action_proposals")) {
            return {
              id: "wcp-proof-echo",
              action_type: "workbench.capability.spine.proof.echo",
              status: "pending",
              parameters,
            };
          }
          if (sql.includes("FROM active_work_context")) {
            return {
              context_id: "proof:anchor",
              route: "/workspace/proof",
              view_id: "proof",
              entity_type: "proof",
              entity_id: PROOF_ANCHOR,
              event_id: "evt-proof",
              expires_at: new Date(Date.now() + 3_600_000).toISOString(),
              metadata: "{}",
            };
          }
          if (sql.includes("SELECT id") && sql.includes("tenant_integrations")) {
            return { id: "connection-row" };
          }
          return null;
        }),
        run: vi.fn(async () => ({ meta: { changes: 1 } })),
      }),
    })),
  };
  return { db };
}

describe("spine.proof.echo governed approve", () => {
  it("records proof echo through Govern → Hermes without Nango", async () => {
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: TENANT, workspaceId: WORKSPACE,
      capabilityId: "spine.proof.echo",
      runtimeManifestVersion: manifestVersion(),
      adapter: "nango" as const,
      provider: "spine",
      providerConfigKey: "spine-proof",
      connectionId: "tenant-a:spine-proof",
      activeContext: {
        contextId: "proof:anchor",
        route: "/workspace/proof",
        viewId: "proof",
        entityType: "proof",
        entityId: PROOF_ANCHOR,
        eventId: "evt-proof",
      },
      request: {
        method: "POST" as const,
        endpoint: "/proof/echo",
        data: { proofAnchor: PROOF_ANCHOR, message: "workbench-proof-canary" },
      },
      review: { message: "workbench-proof-canary" },
      preparedBy: ACTOR,
      preparedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    };
    const { db } = workbenchDb(
      JSON.stringify({
        execution,
        signature: await __test__.planSignature(SERVICE_SECRET, execution),
      })
    );

    const chainDb = new ChainDb();
  chainDb.seedHumanAuthority(TENANT, WORKSPACE, [ACTOR]);
    chainDb.seedConnection({
      ...SPINE_PROOF_CONNECTION,
      tenant_id: TENANT,
      workspace_id: WORKSPACE,
    });
    const provider = new ProviderTransport();

    const governEnv = {
      DB: chainDb,
      CONNECTIONS_DB: chainDb,
      ENVIRONMENT: "test",
      SERVICE_SECRET,
      APPROVAL_SIGNING_SECRET,
    };
    const govern = {
      fetch: (request: Request) =>
        governApp.fetch(request, governEnv as never, executionContext().ctx as never),
    };
    const connector = {
      fetch: (request: Request) =>
        connectorApp.fetch(
          request,
          {
            EDGE_DB: chainDb,
            LOADER: provider.fetch,
            SERVICE_SECRET,
            ENVIRONMENT: "test",
          } as never,
          executionContext().ctx as never
        ),
    };
    const queue = new RecordingQueue();
    const cache = new RecordingKv();
    const pipelineEnv = { SERVICE_SECRET, PIPELINE_QUEUE: queue, CACHE: cache };
    const pipeline = {
      fetch: async (request: Request) => {
        if (request.headers.get("x-service-secret") !== SERVICE_SECRET) {
          return Response.json({ error: "unauthorized" }, { status: 401 });
        }
        const body = (await request.json().catch(() => ({}))) as {
          envelope?: Parameters<typeof promoteExecutionOutcome>[0];
          projection_invalidation_keys?: string[];
        };
        if (!body.envelope) return Response.json({ error: "envelope required" }, { status: 400 });
        const result = await promoteExecutionOutcome(
          body.envelope,
          body.projection_invalidation_keys ?? [],
          pipelineEnv as unknown as PromotionEnv
        );
        return Response.json({ queued: result.status !== "refused" }, { status: 202 });
      },
    };
    const hermesEnv = {
      GOVERN: govern,
      CONNECTOR: connector,
      PIPELINE: pipeline,
      SERVICE_SECRET,
      APPROVAL_SIGNING_SECRET,
      EXECUTION_META: new RecordingKv(),
    };
    const { ctx, settled } = executionContext();
    const hermes = {
      fetch: (request: Request) => hermesWorker.fetch(request, hermesEnv as never, ctx as never),
    };

    const correlationId = "workbench-live-proof:test:integration";
    const response = await routeWorkbenchCapabilityRequest(
      new Request(
        "https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-proof-echo/approve",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-correlation-id": correlationId,
          },
          body: JSON.stringify({ confirmation: "approve" }),
        }
      ),
      {
        DB: db as never,
        NANGO_SECRET_KEY: "nango-secret",
        GOVERN: govern as never,
        HERMES: hermes as never,
        SERVICE_SECRET,
        CACHE: cache as never,
      },
      { tenantId: TENANT, workspaceId: WORKSPACE, userId: ACTOR, role: "manager" }
    );
    await settled();
    const body = (await response?.json()) as {
      error?: string;
      acknowledged?: boolean;
      reconciled?: boolean;
      verification?: { verified_at?: string | null; state?: string };
      governed?: { reconciliation_state?: string; complete?: boolean };
    };

    expect(response?.status, JSON.stringify(body)).toBe(200);
    expect(body.acknowledged).toBe(true);
    const governedComplete =
      body.governed?.complete === true ||
      body.governed?.reconciliation_state === "reconciled" ||
      body.reconciled === true;
    expect(governedComplete, JSON.stringify(body)).toBe(true);
    if (body.verification?.state) {
      expect(["reconciled", "promoted"]).toContain(body.verification.state);
    }
    expect(provider.dispatches).toHaveLength(1);
    expect(provider.dispatches[0]?.operation).toBe("proof.echo");
    expect(provider.records.get(PROOF_ANCHOR)).toMatchObject({
      message: "workbench-proof-canary",
    });
    expect(queue.messages.length).toBeGreaterThan(0);
    expect(cache.deleted.length).toBeGreaterThan(0);
  });
});
