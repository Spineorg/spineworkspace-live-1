/**
 * Shared Govern → Hermes workbench approve fixtures for gateway integration tests.
 * Test-only — not a runtime surface.
 */

import { createServer, type Server } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { vi } from "vitest";
import { signJWT } from "../lib/jwt";
import governRuntime from "../../../govern/src/runtime";
import hermesApp from "../../../hermes/src/index";
import connectorApp from "../../../connector/src/routes/capability";
import {
  ACTOR,
  APPROVAL_SIGNING_SECRET,
  ChainDb,
  ProviderTransport,
  RecordingKv,
  RecordingQueue,
  SALESFORCE_CONNECTION,
  SERVICE_SECRET,
  executionContext,
} from "../../../conformance/src/lib/chain-harness";
import pipelineWorker from "../../../pipeline/src/index";
import {
  BOOTSTRAP_WORKBENCH_RUNTIME_WIRING,
  activateRuntimeBindings,
  compileRuntimeWiring,
  resolveRuntimeBindings,
} from "../runtime-wiring";

export const GOVERNED_TEST_RSA_JWK = {
  kty: "RSA",
  n: "tHFqV3Q9zlkvFsjTXm0bhlwDoND4OJSbmyahtehe-x_kGgYfzmF9oHFAD7ptrIDQCEcepjccDRvm-LdSZBshsnFyAYFmwbWU9G8nE5iIQ0lsZIRsUnDNDi6mr82GQOPYlRnJ5wHFrMajD5ApsmfrPiZYDAddb7Dv84ptaCKq1oQ4iOJ1UsN4PtMg3CajOjpP7VftU_r5b86OQYUp7gajzcaNAjw09-78QO7XA5GO4zO-BSzpI7dV8LfJMDfnYPc1XzHqd3kqbzoBYp1X97nGXGPwKLlSab1IfXsl3crfmqc1CCd4EGCE4dDFstt3eBErdQfSRRjLeZhA5XwUyYQ3Hw",
  e: "AQAB",
  d: "EHGvi8XDpiz5fh2SKa5OzllPWVYB8QIWBjcokI_bLA6VdoutVV0MGlWHzYcjXI-mpcJ5eBNYopcy3uKyBv5z_TOafKmiyC94oigJCx-g92TXFHf--SpffZXhye60d_BrufbOMBe4wIyfqpjsO959kT3kU0BOkxGwZGTuoIlcQU1G7svU_avxc5ykeB-faI64b9dHmaaiWoElcApJBv9aBee49fWy2J18h-mEn7rubII-zPhR0rULGafaNf0o5JFX7tH2IXvFuwVdPOVhA6j6aK1KWvvIRAxG6kyEw8QEqU_s75AImNXWXK7DQnPdCMMR59OjLh4sNOG8nAXqHQvicQ",
  p: "8-ps3LbmucMMZH8Z49YmkNvPkyTYfjpURj2knnVOC4mOS5h0AiHqWlRT7fEoselAlDe4Zj2nNSQhuKTZ4LZ9DNYMGQywB7JVtMQzwaJ6lzxknln94QTL8ZTgkcspO3Rv4jFBT3EhnJt1E1oDse-ymVCK5AevJb8FXATG-np-zJE",
  q: "vWH32EgnRxt680f6h4hVdK1JtdmR4eGuJe5UL8Z1YnDZ5eoADrtXzVlTSNw_7BwPyFgRvfv-QzAzvgopdaD5DfmaiVLfSWjE06BhD7LAxxxo49oVxCuXDMYJnNN7XhjGWOI3WyRRLhOaV_X-xxIFFkBIbEoVxZLijjgEwg4gYK8",
  dp: "q3xZZSPCO0ACanVhwmlBW_7uhUkWXEiuD2QvZKicYkgnnsZkaUtm9HLtPxCZx9tx58L1Bgy6jgYFH0fnVrF2YZvrjYD6Ea8zyo9WxABzp_hx1VL3x0gUCpjc-iOXrZFDSAfRHwUu2GgDe8OBbYxUSK3zuDYe0a7nGbbSHjAZDcE",
  dq: "c6nTzxoyMvGLo-3ACuqvFnWHYTMiL8y_qZbnf847fwXhbtP9eQHeXCJEBWnO-Isi8H8pRtkSr0JPN6_JJnhL48cgJOKiUJlWLNH0tbu8lV66iP528LqWpEyHLmrTG-MRsNNob5e8pOGAEFzDYB2XUcGs-cY9ic9t4uI_ta0fBS0",
  qi: "ebfxD62OtmMD_8G8WzYG57NUdSIpOBtOyOa1gL1xpXVupOBQ-n8GHGISPqX__mIqMmoLgJ-sGxQY8Cx-uyfI2jFOa_4K32cKHG3BlQruKtGRIFSl7f4KwZ5u6ZjdhH_MQ-mJSynuFZ9KW9yJFEPVizYKy_zZ3ttdHwugrXtlVNQ",
  kid: "iw-oauth-key-1",
  alg: "RS256",
  use: "sig",
} as const;

export const hyperdrive = { connectionString: "postgres://hyperdrive.local/db" };
export const governedTenantId = "tenant-a";
export const governedActor = { tenantId: governedTenantId, workspaceId: "wsp_tenant-a", userId: ACTOR, role: "Manager" };
export const governedSalesforceId = "001ABCDEF123456";

export function governedGatewayPublicJwk(): string {
  const { kty, n, e, kid, alg, use } = GOVERNED_TEST_RSA_JWK;
  return JSON.stringify({ kty, n, e, kid, alg, use });
}

export function createGatewayTestCtx(): ExecutionContext {
  return {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  } as unknown as ExecutionContext;
}

export async function mintGovernedGatewayJwt(
  overrides: { tenantId?: string; userId?: string; role?: string } = {}
): Promise<string> {
  process.env.OAUTH_PRIVATE_KEY = JSON.stringify(GOVERNED_TEST_RSA_JWK);
  return signJWT(
    {
      iss: "https://auth.spineworkspace.com",
      aud: "https://app.spineworkspace.com",
      sub: overrides.userId ?? ACTOR,
      email: "rep@test.local",
      tenant_id: overrides.tenantId ?? governedTenantId,
      role: overrides.role ?? "Manager",
      scope: "mcp:tools",
      exp: Math.floor(Date.now() / 1000) + 3600,
    },
    process.env.OAUTH_PRIVATE_KEY
  );
}

export function bootstrapGovernedManifestVersion(): string {
  const registry = [
    {
      providerConfigKey: "salesforce",
      connectionId: `${governedTenantId}:salesforce`,
      status: "active",
    },
  ];
  return activateRuntimeBindings(
    resolveRuntimeBindings(compileRuntimeWiring(BOOTSTRAP_WORKBENCH_RUNTIME_WIRING), registry)
  ).manifestVersion;
}

export function governedActiveWorkContext(): Record<string, string | null> {
  return {
    context_id: "account:spine-acme",
    route: "/workspace/work/account-success/cs-accounts-hub",
    view_id: "cs-accounts-hub",
    entity_type: "account",
    entity_id: "spine-acme",
    event_id: "evt-governed-e2e",
    expires_at: new Date(Date.now() + 3_600_000).toISOString(),
    metadata: JSON.stringify({ entityName: "Acme Corp" }),
  };
}

type GovernedProposalRow = Record<string, string | null>;

function governedProposalForTenant(
  row: GovernedProposalRow,
  tenantId: string = governedTenantId
): GovernedProposalRow {
  return { tenant_id: tenantId, ...row };
}

export type GovernedMembership = {
  id: string;
  principal_id: string;
  tenant_id: string;
  role: string;
  status: string;
};

export function createGovernedWorkbenchDb(
  options: {
    seedProposal?: GovernedProposalRow;
    seedMemberships?: GovernedMembership[];
  } = {}
) {
  const proposals = new Map<string, GovernedProposalRow>();
  const actionRuns = new Map<string, Record<string, string>>();
  if (options.seedProposal?.id) {
    proposals.set(String(options.seedProposal.id), governedProposalForTenant(options.seedProposal));
  }
  const context = governedActiveWorkContext();
  const entities = [
    {
      id: "spine-acme",
      tenant_id: governedTenantId,
      source_id: governedSalesforceId,
      entity_type: "account",
      source: "salesforce",
      status: "active",
      updated_at: new Date().toISOString(),
      data: JSON.stringify({ industry: "Renewal" }),
    },
  ];

  const defaultMemberships: GovernedMembership[] = options.seedMemberships ?? [
    { id: ACTOR, principal_id: ACTOR, tenant_id: governedTenantId, role: "Manager", status: "active" },
    { id: ACTOR, principal_id: ACTOR, tenant_id: "tenant-b", role: "Manager", status: "active" },
    { id: "user-b", principal_id: "user-b", tenant_id: governedTenantId, role: "member", status: "active" },
    { id: "user-viewer", principal_id: "user-viewer", tenant_id: governedTenantId, role: "viewer", status: "active" },
  ];

  const db = {
    prepare: vi.fn((sql: string) => ({
      bind: (...binds: unknown[]) => ({
        all: vi.fn(async () => {
          if (sql.includes("FROM tenant_integrations")) {
            return {
              results: [
                {
                  provider_config_key: "salesforce",
                  nango_connection_id: `${governedTenantId}:salesforce`,
                  status: "active",
                  metadata: "{}",
                },
              ],
            };
          }
          if (sql.includes("FROM tenant_users")) {
            const pid = String(binds[0] ?? "");
            const filtered = defaultMemberships.filter(
              (m) => (m.principal_id === pid || m.id === pid) && m.status === "active"
            );
            return {
              results: filtered.length > 0 ? filtered : defaultMemberships.filter((m) => m.principal_id === ACTOR),
            };
          }
          return { results: [] };
        }),
        first: vi.fn(async () => {
          if (sql.includes("FROM workspaces")) {
            const tenant = String(binds[0] ?? "");
            return defaultMemberships.some((membership) => membership.tenant_id === tenant)
              ? { id: `wsp_${tenant}` } : null;
          }
          if (sql.includes("FROM active_work_context")) return context;
          if (sql.includes("FROM action_runs")) {
            return [...actionRuns.values()].filter(row => row.tenant_id === binds[2] && (row.id === binds[0] || row.plan_id === binds[1]))
              .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))[0] ?? null;
          }
          if (sql.includes("FROM action_proposals")) {
            const planId = String(binds[0] ?? "");
            const row = proposals.get(planId);
            if (!row) return null;
            if (sql.includes("tenant_id") && binds.length >= 2) {
              const queryTenant = String(binds[1] ?? "");
              const rowTenant = String(row.tenant_id ?? governedTenantId);
              if (rowTenant !== queryTenant) return null;
            }
            return row;
          }
          if (sql.includes("FROM tenant_users")) {
            const pid = String(binds[0] ?? binds[1] ?? "");
            const matched = defaultMemberships.find(
              (m) => (m.principal_id === pid || m.id === pid) && m.status === "active"
            );
            return matched ?? { id: ACTOR, tenant_id: governedTenantId, role: "Manager" };
          }
          if (sql.includes("FROM tenant_spine_config")) return null;
          if (sql.includes("FROM spine_entities") && sql.includes("(source_id = ? OR id = ?)")) {
            return (
              entities.find(
                (e) => e.tenant_id === binds[0] && (e.source_id === binds[1] || e.id === binds[2])
              ) || null
            );
          }
          if (sql.includes("FROM spine_entities") && sql.includes("source = 'salesforce'")) {
            return (
              entities.find(
                (e) => e.tenant_id === binds[0] && e.id === binds[1] && e.source === "salesforce"
              ) || null
            );
          }
          if (sql.includes("FROM spine_entities")) {
            return entities.find((e) => e.tenant_id === binds[0] && e.id === binds[1]) || null;
          }
          if (sql.includes("SELECT id, data FROM spine_entities")) {
            return entities.find((e) => e.tenant_id === binds[0] && e.id === binds[1]) || null;
          }
          if (sql.includes("SELECT source_id") && sql.includes("FROM spine_entities")) {
            return (
              entities.find(
                (e) => e.tenant_id === binds[0] && e.id === binds[1] && e.source === "salesforce"
              ) || null
            );
          }
          return null;
        }),
        run: vi.fn(async () => {
          if (sql.includes("INSERT INTO action_proposals")) {
            const row: GovernedProposalRow = governedProposalForTenant(
              {
                id: String(binds[0]),
                action_type: String(binds[2]),
                status: "pending",
                parameters: String(binds[3]),
              },
              String(binds[1] ?? governedTenantId)
            );
            proposals.set(String(binds[0]), row);
          }
          if (sql.includes("UPDATE action_proposals")) {
            const existing = proposals.get(String(binds[0]));
            const expected = sql.includes("SET status = 'executed'") ? "approved" : "pending";
            if (!existing || existing.tenant_id !== binds[1] || existing.status !== expected) return { meta: { changes: 0 } };
            existing.status = expected === "pending" ? "approved" : "executed";
          }
          if (sql.includes("INSERT INTO action_runs")) {
            actionRuns.set(String(binds[0]), { id: String(binds[0]), tenant_id: String(binds[1]), plan_id: String(binds[2]), actor_id: String(binds[3]), created_at: String(binds[4]), status: "running", result: "{}" });
          }
          if (sql.includes("UPDATE action_runs")) {
            const row = actionRuns.get(String(binds[4]));
            if (!row) return { meta: { changes: 0 } };
            row.status = String(binds[0]); row.result = String(binds[2]);
          }
          // EDGE_PROJECTION_WRITE: in-memory harness mock — not runtime SQL execution.
          if (sql.includes("UPDATE spine_entities SET data = ?")) {
            const row = entities.find((e) => e.id === binds[2]);
            if (row) row.data = String(binds[0]);
          }
          if (sql.includes("INSERT INTO spine_" + "entities")) {
            entities.push({
              id: String(binds[0]),
              tenant_id: String(binds[1]),
              entity_type: "execution_evidence",
              source: "workbench_capability",
              status: String(binds[6]),
              data: String(binds[7]),
              updated_at: String(binds[9]),
              source_id: governedSalesforceId,
            });
          }
          return { meta: { changes: 1 } };
        }),
      }),
    })),
  };
  return { db, entities, proposals };
}

export function createGovernedApproveDb(proposal: GovernedProposalRow) {
  return createGovernedWorkbenchDb({ seedProposal: proposal });
}

export const GOVERNED_PLAYWRIGHT_GATEWAY_PORT = Number(
  process.env.GOVERNED_PLAYWRIGHT_GATEWAY_PORT ?? 8789
);

const HARNESS_ROOT = join(dirname(fileURLToPath(import.meta.url)), "../../../..");
export const GOVERNED_E2E_JWT_PATH = join(HARNESS_ROOT, ".cursor/.governed-e2e-jwt");

export function writeGovernedE2eJwt(jwt: string): void {
  mkdirSync(dirname(GOVERNED_E2E_JWT_PATH), { recursive: true });
  writeFileSync(GOVERNED_E2E_JWT_PATH, jwt, "utf8");
}

export function buildGovernedChainServices() {
  const chainDb = new ChainDb();
  chainDb.seedHumanAuthority(governedTenantId, "wsp_tenant-a", [ACTOR]);
  chainDb.seedConnection({
    ...SALESFORCE_CONNECTION,
    tenant_id: governedTenantId,
    workspace_id: "wsp_tenant-a",
    id: "con_sfdc_tenant_a",
  });

  const provider = new ProviderTransport();
  provider.seedRecord(governedSalesforceId, {
    Id: governedSalesforceId,
    Industry: "Legacy",
  });

  const governEnv = {
    DB: chainDb,
    CONNECTIONS_DB: chainDb,
    ENVIRONMENT: "test",
    SERVICE_SECRET,
    APPROVAL_SIGNING_SECRET,
  };
  const govern = {
    fetch: async (request: Request) =>
      governRuntime.fetch(request, governEnv as never, executionContext().ctx as never),
  };

  const connectorEnv = {
    EDGE_DB: chainDb,
    LOADER: provider.fetch,
    SERVICE_SECRET,
    ENVIRONMENT: "test",
  };
  const connector = {
    fetch: async (request: Request) =>
      connectorApp.fetch(request, connectorEnv as never, executionContext().ctx as never),
  };

  const promotionQueue = new RecordingQueue();
  const promotionCache = new RecordingKv();
  const pipelineEnv = {
    SERVICE_SECRET,
    PIPELINE_QUEUE: promotionQueue,
    CACHE: promotionCache,
  };
  const pipelineWaitUntil = executionContext();
  const pipeline = {
    fetch: async (request: Request) =>
      pipelineWorker.fetch(request, pipelineEnv as never, pipelineWaitUntil.ctx as never),
  };

  const hermesWaitUntil = executionContext();
  const hermesEnv = {
    GOVERN: govern,
    CONNECTOR: connector,
    PIPELINE: pipeline,
    SERVICE_SECRET,
    APPROVAL_SIGNING_SECRET,
    EXECUTION_META: { get: async () => null, put: async () => {} },
  };
  const hermes = {
    fetch: async (request: Request) =>
      hermesApp.fetch(request, hermesEnv as never, hermesWaitUntil.ctx as never),
  };

  return {
    provider,
    govern,
    hermes,
    pipeline,
    promotionQueue,
    promotionCache,
    settleHermesWaitUntil: async () => {
      await hermesWaitUntil.settled();
    },
  };
}

export function buildGovernedGatewayEnv(
  db: unknown,
  govern: unknown,
  hermes: unknown,
  cache: { delete: (key: string) => Promise<void> }
) {
  return {
    DB: db as never,
    SERVICE_SECRET,
    GOVERN: govern as never,
    HERMES: hermes as never,
    HYPERDRIVE: hyperdrive as never,
    CACHE: cache as never,
    OAUTH_PRIVATE_KEY: process.env.OAUTH_PRIVATE_KEY,
    OAUTH_PUBLIC_JWK: governedGatewayPublicJwk(),
    ALLOWED_ORIGINS: "https://app.spineworkspace.com,http://localhost:3000",
    CONNECTOR: { fetch: vi.fn(() => new Response("connector ok")) },
    TENANT_RATE_LIMITER: { limit: async () => ({ success: true }) },
    RATE_LIMITS: { get: vi.fn(async () => "0"), put: vi.fn(async () => {}) },
    SESSIONS: { get: vi.fn(async () => null), put: vi.fn(async () => {}) },
  };
}

export type GovernedSalesforceExecution = {
  version: "workbench-capability-plan.v1";
  tenantId: string;
  workspaceId: string;
  capabilityId: "salesforce.account.update";
  runtimeManifestVersion: string;
  adapter: "nango";
  provider: "salesforce";
  providerConfigKey: "salesforce";
  connectionId: string;
  activeContext: {
    contextId: string;
    route: string;
    viewId: string;
    entityType: string;
    entityId: string;
    eventId: string;
  };
  request: {
    method: "PATCH";
    endpoint: string;
    data: { Industry: string };
  };
  review: { industry: string };
  preparedBy: string;
  preparedAt: string;
  expiresAt: string;
};

export function buildGovernedSalesforceExecution(
  overrides: Partial<{ proposalId: string; eventId: string }> = {}
): GovernedSalesforceExecution {
  const preparedAt = new Date().toISOString();
  return {
    version: "workbench-capability-plan.v1",
    tenantId: governedActor.tenantId, workspaceId: governedActor.workspaceId,
    capabilityId: "salesforce.account.update",
    runtimeManifestVersion: bootstrapGovernedManifestVersion(),
    adapter: "nango",
    provider: "salesforce",
    providerConfigKey: "salesforce",
    connectionId: `${governedTenantId}:salesforce`,
    activeContext: {
      contextId: "account:spine-acme",
      route: "/workspace/work/sales/accounts/spine-acme",
      viewId: "sales-accounts",
      entityType: "account",
      entityId: "spine-acme",
      eventId: overrides.eventId ?? "evt-governed",
    },
    request: {
      method: "PATCH",
      endpoint: `/services/data/v60.0/sobjects/Account/${governedSalesforceId}`,
      data: { Industry: "Renewal" },
    },
    review: { industry: "Renewal" },
    preparedBy: ACTOR,
    preparedAt,
    expiresAt: new Date(Date.now() + 60_000).toISOString(),
  };
}

export async function buildGovernedSalesforceProposal(
  proposalId: string,
  executionOverrides?: Partial<{ eventId: string }>
) {
  const execution = buildGovernedSalesforceExecution(executionOverrides);
  const { __test__ } = await import("../workbench-capabilities");
  return {
    id: proposalId,
    action_type: "workbench.capability.salesforce.account.update",
    status: "pending",
    parameters: JSON.stringify({
      execution,
      signature: await __test__.planSignature(SERVICE_SECRET, execution),
    }),
    execution,
  };
}

export const GATEWAY_CANONICAL_ORIGIN = "https://app.spineworkspace.com";

export type GovernedGatewayHttpServer = {
  baseUrl: string;
  close: () => Promise<void>;
};

/** Node HTTP listener that forwards to `gateway.fetch` with the canonical app origin. */
export type GovernedGatewayHttpServerOptions = {
  /** When set, listen on this port instead of an ephemeral port. */
  port?: number;
  /** Respond to GET /health without hitting the Worker. */
  health?: boolean;
};

export async function startGovernedGatewayHttpServer(
  env: ReturnType<typeof buildGovernedGatewayEnv>,
  gatewayFetch: (
    request: Request,
    // Caller passes its own env shape (gateway Env, harness env); forwarded `as never`.
    env: any,
    ctx: ExecutionContext
  ) => Response | Promise<Response>,
  options: GovernedGatewayHttpServerOptions = {}
): Promise<GovernedGatewayHttpServer> {
  let httpServer: Server | undefined;

  httpServer = createServer(async (req, res) => {
    const path = req.url?.split("?")[0] ?? "/";
    if (options.health && req.method === "GET" && path === "/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, mode: "governed-playwright-gateway" }));
      return;
    }
    const url = `${GATEWAY_CANONICAL_ORIGIN}${req.url ?? "/"}`;
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
    }
    const body = Buffer.concat(chunks);
    const headers = new Headers();
    for (const [key, value] of Object.entries(req.headers)) {
      if (value === undefined) continue;
      if (Array.isArray(value)) {
        for (const v of value) headers.append(key, v);
      } else {
        headers.set(key, value);
      }
    }
    const workerResponse = await gatewayFetch(
      new Request(url, { method: req.method, headers, body: body.length ? body : undefined }),
      env as never,
      createGatewayTestCtx()
    );
    res.statusCode = workerResponse.status;
    workerResponse.headers.forEach((value, key) => {
      res.setHeader(key, value);
    });
    const responseBody = Buffer.from(await workerResponse.arrayBuffer());
    res.end(responseBody);
  });

  const listenPort = options.port ?? 0;
  await new Promise<void>((resolve) => {
    httpServer!.listen(listenPort, "127.0.0.1", () => resolve());
  });
  const addr = httpServer.address();
  if (!addr || typeof addr === "string") {
    throw new Error("governed gateway test server failed to bind");
  }

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve, reject) => {
        if (!httpServer?.listening) {
          resolve();
          return;
        }
        httpServer.close((err) => (err ? reject(err) : resolve()));
      }),
  };
}
