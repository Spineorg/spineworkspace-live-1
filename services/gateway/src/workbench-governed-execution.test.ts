/**
 * Workbench approve is the product entry to the governed chain.
 * The provider transport is the only stand-in. Govern, Hermes, and Connector
 * are the real service entrypoints.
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
  SALESFORCE_CONNECTION,
  SERVICE_SECRET,
} from "../../conformance/src/lib/chain-harness";
import {
  promoteExecutionOutcome,
  type PromotionEnv,
} from "../../pipeline/src/promotion/execution-outcome";

const TENANT = "tenant-a";
const WORKSPACE = "wsp_revenue";
const ACTOR = "user-a";
const ACCOUNT_REF = "001ABCDEF123456";

function manifestVersion(): string {
  return activateRuntimeBindings(
    resolveRuntimeBindings(compileRuntimeWiring(BOOTSTRAP_WORKBENCH_RUNTIME_WIRING), [
      { providerConfigKey: "salesforce", connectionId: "tenant-a:salesforce", status: "active" },
      { providerConfigKey: "slack", connectionId: "tenant-a:slack", status: "connected" },
    ])
  ).manifestVersion;
}

function workbenchDb(parameters: string) {
  const calls: Array<{ sql: string; binds: unknown[] }> = [];
  const entities = [
    {
      id: "spine-acme",
      tenant_id: TENANT,
      source_id: ACCOUNT_REF,
      entity_type: "account",
      source: "salesforce",
      status: "active",
      data: "{}",
      updated_at: new Date().toISOString(),
    },
  ];
  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => {
        calls.push({ sql, binds });
        return {
          all: vi.fn(async () => {
            if (sql.includes("FROM tenant_integrations")) {
              return {
                results: [
                  {
                    provider_config_key: "salesforce",
                    nango_connection_id: "tenant-a:salesforce",
                    status: "active",
                    metadata: "{}",
                  },
                  {
                    provider_config_key: "slack",
                    nango_connection_id: "tenant-a:slack",
                    status: "connected",
                    metadata: "{}",
                  },
                ],
              };
            }
            return { results: [] };
          }),
          first: vi.fn(async () => {
            if (sql.includes("SELECT m.role,m.metadata FROM tenant_users")) return { role: "manager", metadata: "{}" };
            if (sql.includes("FROM action_proposals")) {
              return {
                id: "wcp-governed",
                action_type: "workbench.capability.salesforce.account.update",
                status: "pending",
                parameters,
              };
            }
            if (sql.includes("SELECT id") && sql.includes("tenant_integrations")) {
              return { id: "connection-row" };
            }
            if (sql.includes("FROM spine_entities")) {
              return entities.find((row) => row.tenant_id === binds[0] && row.id === binds[1]) || null;
            }
            return null;
          }),
          run: vi.fn(async () => ({ meta: { changes: 1 } })),
        };
      },
    })),
  };
  return { db, calls };
}

describe("Workbench approve enters Govern → Hermes → Connector", () => {
  it("updates the provider through the governed chain and does not call Nango", async () => {
    const execution = {
      version: "workbench-capability-plan.v1" as const,
      tenantId: TENANT, workspaceId: WORKSPACE,
      capabilityId: "salesforce.account.update",
      runtimeManifestVersion: manifestVersion(),
      adapter: "nango" as const,
      provider: "salesforce",
      providerConfigKey: "salesforce",
      connectionId: "tenant-a:salesforce",
      activeContext: {
        contextId: "account:spine-acme",
        route: "/app/work/sales/accounts/spine-acme",
        viewId: "sales-accounts",
        entityType: "account",
        entityId: "spine-acme",
        eventId: "evt-1",
      },
      request: {
        method: "PATCH" as const,
        endpoint: `/services/data/v60.0/sobjects/Account/${ACCOUNT_REF}`,
        data: { Status: "Active", Rating: "Hot" },
      },
      review: { industry: "Renewal" },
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
    chainDb.seedConnection({ ...SALESFORCE_CONNECTION, tenant_id: TENANT, workspace_id: WORKSPACE });
    const provider = new ProviderTransport();
    provider.seedRecord(ACCOUNT_REF, { Id: ACCOUNT_REF, Status: "Prospect", Rating: "Warm" });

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
          { EDGE_DB: chainDb, LOADER: provider.fetch, SERVICE_SECRET, ENVIRONMENT: "test" } as never,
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

    const response = await routeWorkbenchCapabilityRequest(
      new Request("https://app.spineworkspace.com/api/v1/workbench/capability-plans/wcp-governed/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation: "approve" }),
      }),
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
      message?: string;
      governed?: { reconciliation_state?: string; complete?: boolean };
    };

    expect(response?.status, JSON.stringify(body)).toBe(200);
    expect(body.governed?.complete).toBe(true);
    expect(body.governed?.reconciliation_state).toBe("reconciled");
    expect(provider.dispatches).toHaveLength(1);
    expect(provider.dispatches[0]?.input).toMatchObject({
      accountId: ACCOUNT_REF,
      fields: { Status: "Active", Rating: "Hot" },
    });
    expect(provider.records.get(ACCOUNT_REF)).toMatchObject({ Status: "Active", Rating: "Hot" });
    expect(queue.messages.length).toBeGreaterThan(0);
    expect(cache.deleted.length).toBeGreaterThan(0);
  });
});
