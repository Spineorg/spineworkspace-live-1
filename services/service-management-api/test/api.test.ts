import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { migrationStatements, type SqlClient } from "@spineworkspace/service-management";
import { createApp } from "../src/index";
import type { Env } from "../src/env";

const migration = readFileSync(fileURLToPath(new URL("../../../packages/service-management/migrations/0001_control_plane.sql", import.meta.url).href), "utf8");

let db: PGlite;
let sql: SqlClient;

beforeEach(async () => {
  db = new PGlite();
  for (const statement of migrationStatements(migration)) await db.exec(statement);
  sql = { query: async (text, params) => (await db.query(text, params)).rows as never[] };
});

afterEach(async () => {
  await db.close();
  for (const key of ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GOOGLE_API_KEY", "XAI_API_KEY", "AZURE_API_KEY", "HUGGINGFACE_API_KEY"]) delete process.env[key];
});

const infisicalSecrets: Record<string, string> = { CLOUDFLARE_API_TOKEN: "cf-token-from-infisical" };

/** Fake Infisical (v4 single-secret reads) and Cloudflare API, recording every request. */
function upstream(options: { subdomainEnabled?: boolean } = {}) {
  const calls: { url: URL; init?: RequestInit }[] = [];
  let enabled = options.subdomainEnabled ?? false;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    calls.push({ url, init });
    if (url.hostname === "app.infisical.com") {
      const name = decodeURIComponent(url.pathname.split("/").pop() ?? "");
      if (!(name in infisicalSecrets)) return new Response("{}", { status: 404 });
      const view = url.searchParams.get("viewSecretValue") === "true";
      return Response.json({ secret: { secretKey: name, ...(view ? { secretValue: infisicalSecrets[name] } : {}) } });
    }
    if (url.hostname === "api.cloudflare.com") {
      let result: unknown = [];
      if (url.pathname.endsWith("/tokens/verify")) result = { status: "active" };
      else if (url.pathname.endsWith("/subdomain") && init?.method === "POST") { enabled = true; result = { enabled: true }; }
      else if (url.pathname.endsWith("/subdomain")) result = { enabled };
      return Response.json({ success: true, result, result_info: { total_pages: 1 } });
    }
    return new Response("not found", { status: 404 });
  };
  return { fetchImpl, calls };
}

function env(overrides: Partial<Env> = {}): Env {
  return {
    ENVIRONMENT: "production",
    UI_ORIGINS: "https://ui.example",
    CLOUDFLARE_ACCOUNT_ID: "test-account",
    INFISICAL_PROJECT_ID: "project-1",
    INFISICAL_ENVIRONMENT: "prod",
    INFISICAL_TOKEN: { get: async () => "infisical-test-token" },
    ...overrides,
  };
}

function app(fetchImpl: typeof fetch, database: SqlClient | null = sql) {
  return createApp({ sql: () => database, fetch: fetchImpl, secretCacheMs: 0 });
}

const json = (body: unknown) => ({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

describe("health", () => {
  it("reports itself by name, so a probe of this Worker is not a mismatch", async () => {
    const response = await app(upstream().fetchImpl).request("/health", {}, env());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ schemaVersion: "service-management-api.v1", service: "service-management-api", status: "ok" });
  });

  it("is ready only when the control-plane tables answer", async () => {
    const ready = await app(upstream().fetchImpl).request("/health/ready", {}, env());
    expect(await ready.json()).toMatchObject({ service: "service-management-api", status: "ready", checks: { database: "ready", secrets: "verified" } });
    const empty = new PGlite();
    const notReady = await app(upstream().fetchImpl, { query: async (text, params) => (await empty.query(text, params)).rows as never[] }).request("/health/ready", {}, env());
    expect(notReady.status).toBe(503);
    expect(await notReady.json()).toMatchObject({ status: "not_ready", checks: { database: "tables_missing" } });
    await empty.close();
    const unbound = await app(upstream().fetchImpl, null).request("/health/ready", {}, env());
    expect(await unbound.json()).toMatchObject({ status: "not_ready", checks: { database: "not_configured" } });
  });
});

describe("secret readiness", () => {
  it("reports whether Infisical accepts the token, without naming or reading any secret", async () => {
    const rejected: typeof fetch = async (input) => new URL(String(input)).hostname === "app.infisical.com" ? new Response("{}", { status: 401 }) : new Response("{}", { status: 404 });
    const response = await app(rejected).request("/health/ready", {}, env());
    const body = await response.text();
    expect(JSON.parse(body)).toMatchObject({ checks: { database: "ready", secrets: "authentication_failed" } });
    expect(body).not.toContain("CLOUDFLARE_API_TOKEN");
    const unbound = await app(upstream().fetchImpl).request("/health/ready", {}, env({ INFISICAL_TOKEN: undefined }));
    expect(await unbound.json()).toMatchObject({ checks: { secrets: "not_configured" } });
  });
});

describe("declared data", () => {
  it("serves services, runners and topology with a schema version", async () => {
    const client = app(upstream().fetchImpl);
    const services = await (await client.request("/api/services", {}, env())).json() as { schemaVersion: string; services: unknown[] };
    expect(services.schemaVersion).toBe("service-management.v1");
    expect(services.services.length).toBeGreaterThan(20);
    expect(await (await client.request("/api/runners", {}, env())).json()).toMatchObject({ schemaVersion: "service-management-api.v1" });
    expect(await (await client.request("/api/topology", {}, env())).json()).toMatchObject({ schemaVersion: "service-management-api.v1" });
  });

  it("refuses a probe of an unknown service", async () => {
    const response = await app(upstream().fetchImpl).request("/api/services/probe", json({ serviceId: "nope" }), env());
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({ state: "service_not_found" });
  });
});

describe("cross-origin access", () => {
  it("allows preflight only from the configured UI origins", async () => {
    const allowed = await app(upstream().fetchImpl).request("/api/services", { method: "OPTIONS", headers: { origin: "https://ui.example", "access-control-request-method": "GET" } }, env());
    expect(allowed.headers.get("access-control-allow-origin")).toBe("https://ui.example");
    const refused = await app(upstream().fetchImpl).request("/api/services", { method: "OPTIONS", headers: { origin: "https://elsewhere.example", "access-control-request-method": "GET" } }, env());
    expect(refused.headers.get("access-control-allow-origin")).toBeNull();
  });
});

describe("production without sign-in", () => {
  it.each([
    ["POST", "/api/cloudflare/plan", { operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }],
    ["POST", "/api/cloudflare/execute", { planHash: "sha256:x", auditReason: "Reviewed" }],
    ["POST", "/api/models/delegate", { agentId: "evidence-review", prompt: "Review" }],
    ["GET", "/api/models/runs", null],
    ["GET", "/api/models/runs/run-1", null],
    ["GET", "/api/executions", null],
    ["GET", "/api/secrets", null],
  ])("%s %s returns authorization_required", async (method, path, body) => {
    const response = await app(upstream().fetchImpl).request(path, body ? { ...json(body), method } : { method }, env());
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ schemaVersion: "service-management-api.v1", state: "authorization_required", reason: "sign_in_not_configured" });
  });

  it("verifies the Infisical-held Cloudflare token but returns no resources", async () => {
    const { fetchImpl, calls } = upstream();
    const inventory = await (await app(fetchImpl).request("/api/cloudflare/inventory", {}, env())).json() as { state: string; groups: unknown[]; connection: { tokenState: string } };
    expect(inventory.state).toBe("authorization_required");
    expect(inventory.connection.tokenState).toBe("verified");
    expect(inventory.groups).toEqual([]);
    const verify = calls.find((call) => call.url.pathname.endsWith("/tokens/verify"));
    expect(new Headers(verify?.init?.headers).get("authorization")).toBe("Bearer cf-token-from-infisical");
  });
});

describe("development principal", () => {
  const development = () => env({ ENVIRONMENT: "development", CLOUDFLARE_CONTROL_ENABLED: "1" });

  it("stores a plan in the SQL plane and lists it with its receipt in executions", async () => {
    const client = app(upstream().fetchImpl);
    const planned = await (await client.request("/api/cloudflare/plan", json({ operation: "cloudflare.worker.subdomain.set", scriptName: "worker-one", enabled: true }), development())).json() as { state: string; plan: { planHash: string } };
    expect(planned.state).toBe("approval_required");
    const executed = await (await client.request("/api/cloudflare/execute", json({ planHash: planned.plan.planHash, auditReason: "Enable the reviewed hostname" }), development())).json() as { state: string };
    expect(executed.state).toBe("reconciled");
    const executions = await (await client.request("/api/executions", {}, development())).json() as { schemaVersion: string; plans: { planHash: string; state: string }[]; receipts: { stage: string }[] };
    expect(executions.schemaVersion).toBe("service-management-api.v1");
    expect(executions.plans.map((item) => item.planHash)).toEqual([planned.plan.planHash]);
    expect(executions.plans[0].state).toBe("approved");
    expect(executions.receipts.map((item) => item.stage)).toEqual(["reconciled"]);
  });

  it("refuses to execute while Cloudflare changes are off", async () => {
    const response = await app(upstream().fetchImpl).request("/api/cloudflare/execute", json({ planHash: "sha256:x", auditReason: "Reviewed" }), env({ ENVIRONMENT: "development" }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ schemaVersion: "service-management-api.v1", state: "cloudflare_control_disabled" });
  });

  it("reports each declared secret's state in Infisical, without values", async () => {
    const response = await app(upstream().fetchImpl).request("/api/secrets", {}, env({ ENVIRONMENT: "development" }));
    const body = await response.text();
    const secrets = JSON.parse(body) as { connection: string; refs: { name: string; state: string }[] };
    expect(secrets.connection).toBe("verified");
    expect(secrets.refs.find((ref) => ref.name === "CLOUDFLARE_API_TOKEN")?.state).toBe("present");
    expect(secrets.refs.find((ref) => ref.name === "OPENAI_API_KEY")?.state).toBe("missing");
    expect(body).not.toContain("cf-token-from-infisical");
    expect(body).not.toContain("infisical-test-token");
  });

  it("saves a delegation without a runnable provider as unavailable, and lists it", async () => {
    const client = app(upstream().fetchImpl);
    const delegated = await (await client.request("/api/models/delegate", json({ agentId: "evidence-review", prompt: "Review this evidence" }), env({ ENVIRONMENT: "development" }))).json() as { state: string; delegation: { id: string; output: null } };
    expect(delegated.state).toBe("unavailable");
    expect(delegated.delegation.output).toBeNull();
    const runs = await (await client.request("/api/models/runs", {}, env({ ENVIRONMENT: "development" }))).json() as { runs: { id: string }[] };
    expect(runs.runs.map((item) => item.id)).toEqual([delegated.delegation.id]);
    const one = await (await client.request(`/api/models/runs/${delegated.delegation.id}`, {}, env({ ENVIRONMENT: "development" }))).json() as { run: { id: string } };
    expect(one.run.id).toBe(delegated.delegation.id);
  });

  it("rejects a plan request that is not a known Cloudflare action", async () => {
    const response = await app(upstream().fetchImpl).request("/api/cloudflare/plan", json({ operation: "cloudflare.zone.delete", zone: "x" }), env({ ENVIRONMENT: "development", CLOUDFLARE_CONTROL_ENABLED: "1" }));
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ state: "invalid_request" });
  });
});

describe("storage", () => {
  it("answers storage_not_configured when no database is bound", async () => {
    const response = await app(upstream().fetchImpl, null).request("/api/executions", {}, env({ ENVIRONMENT: "development" }));
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ state: "storage_not_configured" });
  });
});
