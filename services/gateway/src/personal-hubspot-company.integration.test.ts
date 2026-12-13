import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, expect, it, vi } from "vitest";
import type { PipelineQueueMessage } from "@spineworkspace/types";
import connectorWorker from "../../connector/src/index";
import governWorker from "../../govern/src/runtime";
import hermesWorker from "../../hermes/src/index";
import loaderWorker from "../../loader/src/index";
import normalizer from "../../pipeline/src/normalizer/index";
import pipeline from "../../pipeline/src/index";
import { executionContext, RecordingKv } from "../../conformance/src/lib/chain-harness";
import { PERSONAL_HUBSPOT_GRANTS, routePersonalHubSpotCompany } from "./personal-hubspot-company";
import { persistManualWorkCanonical } from "./canonical-registration";
import { routeManualWorkRequest, type EntryDb } from "./universal-entry";
import { HUBSPOT_ADOPTION_PATH, routeHubSpotAdoption } from "./hubspot-adoption";

const { continuityRows, companyRows, intakeReceipts } = vi.hoisted(() => ({
  continuityRows: [] as Record<string, unknown>[],
  companyRows: [] as Record<string, unknown>[],
  intakeReceipts: new Map<string, Record<string, unknown>>(),
}));
vi.mock("@neondatabase/serverless", () => ({
  neon: () => {
    const sql = (parts: TemplateStringsArray, ...values: unknown[]) => {
      const query = parts.join("?");
      // This is an owner-contract fixture, not proof of PostgreSQL atomicity.
      // The dedicated canonical-intake PostgreSQL suite proves real transactions.
      if (query.includes("spine.write_canonical_intake_event(")) {
        const [tenantId, workspaceId, eventId, eventHash, outboxId, serialized] = values;
        if (![tenantId, workspaceId, eventId, eventHash, outboxId, serialized].every(value => typeof value === "string")) throw new Error("invalid fixture intake parameters");
        const payload: unknown = JSON.parse(String(serialized));
        if (!payload || typeof payload !== "object" || !("canonical_id" in payload) || !("tenant_id" in payload) ||
            !("entity_type" in payload) || !("source_record_id" in payload) || !("source_connector" in payload) ||
            !("data" in payload) || !("evidence_refs" in payload) || payload.tenant_id !== tenantId) throw new Error("invalid fixture intake payload");
        const key = JSON.stringify([tenantId, eventId]), prior = intakeReceipts.get(key);
        if (prior && (prior.workspace_id !== workspaceId || prior.event_hash !== eventHash || prior.canonical_id !== payload.canonical_id)) throw new Error("canonical_intake_event_conflict");
        if (prior) return Promise.resolve([{ event_receipt: prior, replayed: true }]);
        const version = companyRows.filter(row => row.tenantId === tenantId && row.canonicalId === payload.canonical_id).length + 1;
        companyRows.push({ canonicalId: payload.canonical_id, tenantId, sourceId: payload.source_record_id });
        const committedAt = new Date().toISOString();
        const receipt = { tenant_id: tenantId, workspace_id: workspaceId, event_id: eventId, event_hash: eventHash,
          canonical_id: payload.canonical_id, entity_id: `entity-${String(eventId)}`, timeline_id: `timeline-${String(eventId)}`,
          projection_id: `projection-${String(eventId)}`, entity_type: payload.entity_type, entity_version: version, projection_version: version,
          outbox_id: outboxId, committed_at: committedAt, canonical_evidence_refs: JSON.stringify(payload.evidence_refs),
          promotion_event: { event: "spine.written", tenant_id: tenantId, entity_id: payload.canonical_id,
            entity_type: payload.entity_type, source: payload.source_connector ?? "pipeline",
            written_at: committedAt, data: payload.data } };
        intakeReceipts.set(key, receipt);
        return Promise.resolve([{ event_receipt: receipt, replayed: false }]);
      }
      if (query.includes("FROM spine.canonical_intake_events r")) {
        const [tenantId, workspaceId, eventId, eventHash, canonicalId] = values;
        const receipt = intakeReceipts.get(JSON.stringify([tenantId, eventId]));
        if (!query.includes("JOIN public.spine_entities") || !query.includes("JOIN public.spine_timeline") || !query.includes("JOIN spine.entities")) throw new Error("fixture requires independent owner joins");
        return Promise.resolve(receipt && receipt.workspace_id === workspaceId && receipt.event_hash === eventHash && receipt.canonical_id === canonicalId ? [receipt] : []);
      }
      if (query.includes("INSERT INTO spine_entities (")) {
        companyRows.push({ canonicalId: values[1], tenantId: values[3], sourceId: values[18] });
      }
      if (query.includes("INSERT INTO spine.continuity_runs")) {
        continuityRows.push({
          run_id: values[1], tenant_id: values[2], work_id: values[3], execution_id: values[18],
          reconciliation_id: values[29], reconciliation_state: values[30], write_revision: values[39],
          write_intent_id: values[40],
        });
      }
      if (query.includes("FROM spine.continuity_runs")) {
        if (query.includes("WHERE run_id")) {
          return Promise.resolve(continuityRows.filter(row => row.run_id === values[0] && row.tenant_id === values[1]));
        }
        return Promise.resolve(continuityRows.filter(row =>
          row.tenant_id === values[0] && row.work_id === values[1] && row.reconciliation_id === values[2]));
      }
      return Promise.resolve([]);
    };
    return Object.assign(sql, { transaction: (queries: Promise<unknown>[]) => Promise.all(queries) });
  },
}));

const owner = { tenantId: "fixture-tenant", workspaceId: "fixture-workspace", actorId: "fixture-owner" };
const intent = "11111111-1111-4111-8111-111111111111";
const company = "71021";
const secret = "fixture-service-secret";
const update = "Verified fixture description";
const edgeId = `hubspot:account:${owner.tenantId}:${encodeURIComponent(`hubspot:42:${company}`)}`;
const load = (file: string) => readFileSync(new NodeURL(`../../../${file}`, import.meta.url), "utf8");
const migration = (file: string) => load(`sql-migrations/d1/${file}.sql`);

function initializeWorkStore(raw: DatabaseSync) {
  raw.exec("PRAGMA foreign_keys = ON");
  raw.exec(load("services/tenants/migrations/0001_init_tenants.sql"));
  raw.exec(migration("012_workbench_runtime_wiring"));
  // Existing test D1 has these columns; the new migration must not redefine
  // either owner table or assume Context Fetch's incompatible parent keys.
  raw.exec("ALTER TABLE tenant_users ADD COLUMN principal_id TEXT");
  raw.exec("ALTER TABLE spine_entities ADD COLUMN source_tool TEXT");
  raw.exec(migration("034_entity_spine_projection"));
  raw.prepare("INSERT INTO tenants (id, name, slug) VALUES (?, 'Fixture tenant', 'fixture-tenant')").run(owner.tenantId);
  raw.prepare("INSERT INTO tenant_users (id, principal_id, tenant_id, email, role, status) VALUES ('owner-membership', ?, ?, 'owner@fixture.invalid', 'Owner', 'active')")
    .run(owner.actorId, owner.tenantId);
  raw.prepare("INSERT INTO workspaces (id, tenant_id, name) VALUES (?, ?, 'Fixture workspace')").run(owner.workspaceId, owner.tenantId);
}

function createOwnedWork(raw: DatabaseSync, workspaceId = owner.workspaceId) {
  return routeManualWorkRequest(new Request("https://gateway.fixture/api/v1/work", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Follow up on the selected company" }),
  }), database(raw) as unknown as EntryDb, {
    tenantId: owner.tenantId, workspaceId, principalId: owner.actorId, role: "owner",
  }, (work) => persistManualWorkCanonical(undefined, work));
}

function database(raw: DatabaseSync) {
  let batchTail = Promise.resolve();
  function prepare(sql: string, values: SQLInputValue[] = []) {
    function boundStatement() {
      if (!/\?\d/.test(sql)) return { statement: raw.prepare(sql), params: values };
      // D1 binds numbered placeholders positionally. Node 22 SQLite treats
      // them as names, so keep their indexes when translating to bare placeholders.
      let maxIndex = 0;
      const params: SQLInputValue[] = [];
      const text = sql.replace(/\?(\d+)?/g, (_, number: string | undefined) => {
        const index = number === undefined ? maxIndex + 1 : Number(number);
        maxIndex = Math.max(maxIndex, index);
        if (index < 1 || index > values.length) throw new Error("Missing fixture bind value");
        params.push(values[index - 1]);
        return "?";
      });
      return { statement: raw.prepare(text), params };
    }
    return {
      bind: (...args: SQLInputValue[]) => prepare(sql, args),
      async first() {
        const { statement, params } = boundStatement();
        return statement.get(...params) ?? null;
      },
      async all() {
        const { statement, params } = boundStatement();
        return { success: true, results: statement.all(...params) };
      },
      async run() {
        const { statement, params } = boundStatement();
        return { success: true, meta: { changes: Number(statement.run(...params).changes) } };
      },
    };
  }
  return {
    prepare,
    async batch(statements: ReturnType<typeof prepare>[]) {
      const previous = batchTail;
      let release!: () => void;
      batchTail = new Promise<void>(resolve => { release = resolve; });
      await previous;
      raw.exec("BEGIN");
      try {
        const results = [];
        for (const stmt of statements) results.push(await stmt.run());
        raw.exec("COMMIT");
        return results;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      } finally {
        release();
      }
    },
  };
}

afterEach(() => { vi.unstubAllGlobals(); continuityRows.length = 0; companyRows.length = 0; intakeReceipts.clear(); });

it.each(["personal", "adopted"])("grants one company through %s authorization, verifies a governed update and resumes the same Work", async (mode) => {
  const edge = new DatabaseSync(":memory:");
  const authority = new DatabaseSync(":memory:");
  try {
    initializeWorkStore(edge);
    authority.exec(migration("013_capability_fabric_authority"));
    authority.exec(load("services/govern/migrations/001_human_decisions.sql"));
    authority.exec(load("services/govern/migrations/003_execution_refusals.sql"));
    edge.exec(migration("013_capability_fabric_authority"));
    edge.exec(migration("014_connection_binding_authorization_status"));
    edge.exec(migration("031_managed_connection_intents"));
    edge.exec(migration("033_personal_hubspot_company_grants"));
    edge.exec(migration("035_personal_hubspot_broker_references"));
    edge.exec(load("services/pipeline/migrations/0003_entity_spine.sql"));
    edge.exec(load("services/pipeline/migrations/0013_domain_data_tenant_id.sql"));
    edge.exec(load("services/pipeline/migrations/0017_pipeline_console.sql"));
    edge.exec(load("services/pipeline/migrations/0018_canonical_cache_handoffs.sql"));
    const createdWork = await createOwnedWork(edge);
    expect(createdWork.status, await createdWork.clone().text()).toBe(201);
    const workResult = await createdWork.json() as { work: { id: string }; canonical: { state: string } };
    const work = workResult.work.id;
    expect(work).toMatch(/^work-[a-f0-9-]{36}$/);
    expect(workResult.canonical.state).toBe("unbound");
    edge.prepare(`INSERT INTO managed_connection_intents VALUES (?, ?, ?, ?, 'hubspot', 'hubspot-nango-personal-v1',
      'development', 1, 1, '2026-01-01', '2026-01-01')`).run(intent, owner.tenantId, owner.workspaceId, owner.actorId);
    const db = database(edge);
    const auth = database(authority);
    const messages: PipelineQueueMessage[] = [];
    const promotionMessages: PipelineQueueMessage[] = [];
    const tags = { end_user_id: intent, spine_connection_mode: "personal", spine_intent_version: "1" };
    const broker = { connection_id: "fixture-broker-id", provider: "hubspot", provider_config_key: mode === "adopted" ? "hubspot" : "hubspot-personal-test", tags, errors: [] };
    const source = { reference: "approved-existing", revision: "1", label: "Approved fixture account", ...owner,
      integrationId: "hubspot", connectionId: broker.connection_id, portalId: "42" };
    const approvedSources = JSON.stringify([source]);
    let configuredSources = mode === "adopted" ? approvedSources : undefined;
    const providerCalls: string[] = [];
    let description = "Before";
    let portal: number | undefined = 42;
    let scopes = ["crm.objects.companies.read", "crm.objects.companies.write"];
    let misread = false;
    let beforeBrokerRead: (() => void) | null = null;
    vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
      expect(init?.redirect).toBe("manual");
      const url = new URL(input);
      if (url.origin === "https://broker.fixture" && !url.pathname.startsWith("/proxy/")) {
        if (url.pathname === "/connections") {
          expect(url.searchParams.get("tags[end_user_id]")).toBe(intent);
          return Response.json({ connections: [broker] });
        }
        expect(url.pathname).toBe("/connections/fixture-broker-id");
        const intervene = beforeBrokerRead;
        beforeBrokerRead = null;
        intervene?.();
        return Response.json({
          ...broker,
          credentials: {
            access_token: "synthetic-hubspot-token",
            raw: { hub_id: portal, scopes },
          },
        });
      }
      expect(url.origin).toBe(mode === "adopted" ? "https://broker.fixture" : "https://api.hubapi.com");
      expect(url.pathname).toBe(`${mode === "adopted" ? "/proxy" : ""}/crm/v3/objects/companies/${company}`);
      expect(new Headers(init?.headers).get("authorization")).toBe(mode === "adopted" ? "Bearer synthetic-nango-token" : "Bearer synthetic-hubspot-token");
      if (mode === "adopted") {
        expect(new Headers(init?.headers).get("provider-config-key")).toBe("hubspot");
        expect(new Headers(init?.headers).get("connection-id")).toBe(broker.connection_id);
      }
      providerCalls.push(init?.method ?? "GET");
      if (init?.method === "PATCH") description = JSON.parse(String(init.body)).properties.description;
      return Response.json({
        id: company, archived: false,
        properties: { name: "Fixture Company", website: "fixture.example", description: misread && init?.method === "GET" ? "Unchanged" : description },
      });
    });
    const waits = executionContext();
    const ctx = waits.ctx as never;
    const loader = { fetch: (request: Request) => loaderWorker.fetch(request, {
      EDGE_DB: db, SERVICE_SECRET: secret, NANGO_SECRET_KEY: "synthetic-nango-token",
      NANGO_BASE_URL: "https://broker.fixture", HUBSPOT_PERSONAL_NANGO_INTEGRATION_ID: "hubspot-personal-test",
      HUBSPOT_APPROVED_CONNECTIONS: configuredSources,
      PIPELINE_QUEUE: { async send(message: PipelineQueueMessage) { messages.push(message); } },
    } as never) };
    let responseOnlyObservation = false;
    const connector = { fetch: async (request: Request) => {
      const response = await connectorWorker.fetch(request, {
      EDGE_DB: db, SERVICE_SECRET: secret, LOADER: loader, ENVIRONMENT: "test",
      } as never, ctx);
      if (!responseOnlyObservation || !request.url.endsWith("/observe") || !response.ok) return response;
      const body = await response.json() as { observed_effects: Record<string, unknown>[] };
      return Response.json({ observed_effects: body.observed_effects.map(effect => ({ ...effect, source: "provider_response" })) });
    } };
    for (const path of ["/api/v1/loader/personal-hubspot/grants", "/internal/personal-hubspot/grants/11111111-1111-4111-8111-111111111111/update"]) {
      expect((await connector.fetch(new Request(`https://connector${path}`, {
        method: "POST", headers: { "x-service-secret": secret }, body: "{}",
      }))).status).toBe(404);
    }
    let beforePreflight: (() => void) | null = null;
    const govern = { fetch: (request: Request) => {
      if (new URL(request.url).pathname === "/v1/authority/execution-preflight") {
        const intervene = beforePreflight;
        beforePreflight = null;
        intervene?.();
      }
      return governWorker.fetch(request, {
      DB: auth, CONNECTIONS_DB: db, SERVICE_SECRET: secret, APPROVAL_SIGNING_SECRET: "fixture-approval",
      ENVIRONMENT: "test",
    } as never, ctx); } };
    const readWorkspaceApprovals = (actor = owner, role = "Owner") => govern.fetch(
      new Request("https://govern/v1/approvals/workspace-queue", { headers: {
        "x-service-secret": secret,
        "x-actor-id": actor.actorId,
        "x-actor-type": "human",
        "x-actor-roles": role,
        "x-tenant-id": actor.tenantId,
        "x-workspace-id": actor.workspaceId,
      } }),
    );
    const pipelinePort = { fetch: (request: Request) => pipeline.fetch(request, {
      SERVICE_SECRET: secret, CACHE: new RecordingKv(), DATABASE_URL: "postgres://fixture.invalid/spine",
      PIPELINE_QUEUE: { async send(message: PipelineQueueMessage) { promotionMessages.push(message); } },
    } as never, ctx) };
    const hermes = { fetch: (request: Request) => hermesWorker.fetch(request, {
      GOVERN: govern, CONNECTOR: connector, SERVICE_SECRET: secret, APPROVAL_SIGNING_SECRET: "fixture-approval",
      EXECUTION_META: new RecordingKv(),
      PIPELINE: pipelinePort,
    } as never, ctx) };
    const env = {
      DB: db, CONNECTOR: connector, GOVERN: govern, HERMES: hermes, PIPELINE: pipelinePort, HUBSPOT_PERSONAL_CONNECTION_ENVIRONMENT: "development",
    } as unknown as Parameters<typeof routePersonalHubSpotCompany>[1];

    const call = (path: string, payload?: unknown, scope = owner, role = "Owner") =>
      routePersonalHubSpotCompany(new Request(`https://gateway.fixture${PERSONAL_HUBSPOT_GRANTS}${path}`, {
        method: payload === undefined ? "GET" : "POST",
        headers: { "content-type": "application/json", "x-actor-id": "forged-request-value" },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      }), env, scope, role, secret);

    if (mode === "adopted") {
      const adopt = (payload: unknown, scope = owner, role = "Owner") => routeHubSpotAdoption(new Request(`https://gateway.fixture${HUBSPOT_ADOPTION_PATH}`, {
        method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json" },
      }), { ...env, HUBSPOT_APPROVED_CONNECTIONS: approvedSources }, scope, role, secret);
      const selection = { reference: source.reference, revision: source.revision };
      expect((await adopt(selection, owner, "Member")).status).toBe(403);
      expect((await adopt(selection, { ...owner, tenantId: "foreign" })).status).toBe(403);
      expect((await adopt(selection, { ...owner, workspaceId: "foreign" })).status).toBe(403);
      expect((await adopt(selection, { ...owner, actorId: "foreign" })).status).toBe(403);
      expect((await adopt({ ...selection, revision: "stale" })).status).toBe(403);
      expect((await adopt({ ...selection, connectionId: broker.connection_id })).status).toBe(400);
      for (const change of ["version", "disabled", "demoted", "revoked"]) {
        beforeBrokerRead = () => {
          if (change === "version") edge.prepare("UPDATE managed_connection_intents SET version=version+1 WHERE id=?").run(intent);
          else if (change === "disabled") edge.prepare("UPDATE managed_connection_intents SET enabled=0,version=version+1 WHERE id=?").run(intent);
          else if (change === "demoted") edge.prepare("UPDATE tenant_users SET role='Member' WHERE principal_id=?").run(owner.actorId);
          else edge.prepare("UPDATE tenant_users SET status='revoked' WHERE principal_id=?").run(owner.actorId);
        };
        expect((await adopt(selection)).status, change).toBe(403);
        expect(edge.prepare("SELECT count(*) AS count FROM personal_hubspot_broker_references").get()).toEqual({ count: 0 });
        edge.prepare("UPDATE managed_connection_intents SET version=1,enabled=1 WHERE id=?").run(intent);
        edge.prepare("UPDATE tenant_users SET role='Owner',status='active' WHERE principal_id=?").run(owner.actorId);
      }
      for (const mismatch of ["provider", "integration", "account"]) {
        if (mismatch === "provider") broker.provider = "salesforce";
        else if (mismatch === "integration") broker.provider_config_key = "another-integration";
        else portal = 99;
        expect((await adopt(selection)).status, mismatch).toBe(403);
        broker.provider = "hubspot"; broker.provider_config_key = "hubspot"; portal = 42;
      }
      scopes.push("crm.objects.contacts.write", "crm.objects.deals.write");
      const competing = await Promise.all([adopt(selection), adopt(selection)]);
      expect(competing.filter(result => result.status === 201)).toHaveLength(1);
      expect(competing.filter(result => [403, 409].includes(result.status))).toHaveLength(1);
      const adopted = competing.find(result => result.status === 201)!;
      expect(adopted.status, await adopted.clone().text()).toBe(201);
      expect(await adopted.json()).toMatchObject({ adopted: { reference: source.reference, state: "authorized" } });
      expect(edge.prepare("SELECT version FROM managed_connection_intents WHERE id = ?").get(intent)).toEqual({ version: 2 });
      expect((await adopt(selection)).status).toBe(200);
      expect(edge.prepare("SELECT count(*) AS count FROM personal_hubspot_broker_references").get()).toEqual({ count: 1 });
    }

    expect((await call("", { companyId: company, actorId: "other" })).status).toBe(400);
    expect((await call("", { companyId: company }, { ...owner, actorId: "other" })).status).toBe(403);
    portal = undefined;
    expect((await call("", { companyId: company, allowUpdate: true })).status).toBe(mode === "adopted" ? 403 : 503);
    portal = 42;
    scopes = ["crm.objects.companies.read"];
    expect((await call("", { companyId: company, allowUpdate: true })).status).toBe(403);
    expect(edge.prepare("SELECT count(*) AS count FROM personal_hubspot_company_grants").get()).toEqual({ count: 0 });
    expect(providerCalls).toEqual([]);
    scopes = [...scopes, "crm.objects.companies.write", ...(mode === "adopted" ? ["crm.objects.contacts.write"] : [])];
    const created = await call("", { companyId: company, allowUpdate: true });
    expect(created.status, await created.clone().text()).toBe(201);
    expect(edge.prepare("SELECT granted_scopes FROM tenant_connections").get()).toEqual({ granted_scopes: JSON.stringify(["crm.objects.companies.read", "crm.objects.companies.write"]) });
    const { grantId } = await created.json() as { grantId: string };
    if (mode === "adopted") {
      configuredSources = undefined;
      expect((await call(`/${grantId}/intake`, {})).status).toBe(403);
      configuredSources = approvedSources;
      edge.prepare("UPDATE managed_connection_intents SET version=version+1 WHERE id=?").run(intent);
      expect((await call(`/${grantId}/intake`, {})).status).toBe(404);
      edge.prepare("UPDATE managed_connection_intents SET version=version-1 WHERE id=?").run(intent);
      expect(providerCalls).toEqual([]);
    }
    const prefix = `/${grantId}`;
    expect(await (await call("")).json()).toEqual({ grants: [{ grantId, companyId: company, portalId: "42", allowUpdate: true }] });
    expect(await (await call("", undefined, { ...owner, actorId: "other" })).json()).toEqual({ grants: [] });
    expect(await (await call("", { companyId: company, allowUpdate: true })).json()).toMatchObject({ grantId });
    expect((await call(`${prefix}/intake`, {}, { ...owner, actorId: "other" })).status).toBe(404);
    expect((await call(`${prefix}/intake`, {}, { ...owner, workspaceId: "other" })).status).toBe(404);
    expect((await call(`${prefix}/prepare`, { workId: work, description: update })).status).toBe(409);
    expect(providerCalls).toEqual([]);
    portal = 43;
    expect((await call(`${prefix}/intake`, {})).status).toBe(403);
    portal = 42;
    expect((await call(`${prefix}/intake`, {})).status).toBe(202);
    expect(messages[0]).toMatchObject({ tenant_id: owner.tenantId, payload: { _source_id: company, _hubspot_portal_id: "42" } });
    const ack = vi.fn();
    const retry = vi.fn();
    const pipelineEnv = {
      CACHE_DB: db, CACHE: new RecordingKv(), DATABASE_URL: "postgres://fixture.invalid/spine",
      PIPELINE_QUEUE: { async send(message: PipelineQueueMessage) { messages.push(message); } },
      INTELLIGENCE_QUEUE: { async send() {} }, ACCELERATOR_QUEUE: { async send() {} }, ENABLE_SIGNALS: "false",
    } as unknown as Parameters<typeof normalizer.queue>[1];
    async function drainIntake() {
      for (let stage = 0; stage < 8 && messages.length; stage++) {
        await normalizer.queue({ messages: [{ id: crypto.randomUUID(), attempts: 1, timestamp: new Date(), body: messages.shift(), ack, retry }] } as never, pipelineEnv);
      }
    }
    await drainIntake();
    expect(ack).toHaveBeenCalledTimes(8);
    expect(retry).not.toHaveBeenCalled();
    expect(edge.prepare("SELECT name, source_id FROM grow_data WHERE id = ?").get(edgeId)).toEqual({
      name: "Fixture Company", source_id: company,
    });
    const prepared = await call(`${prefix}/prepare`, { workId: work, description: update });
    expect(prepared.status, await prepared.clone().text()).toBe(201);
    const { planId, decisionId } = await prepared.json() as { planId: string; decisionId: string };
    const approve = { workId: work, planId, decisionId };
    const resume = `${prefix}/resume?workId=${work}&planId=${planId}`;

    // The anchor can lag a current Work update. A stale active anchor must not
    // authorize another prepare or an already prepared provider mutation.
    for (const state of ["completed", "cancelled", "verified"]) {
      edge.prepare("UPDATE spine_entities SET status = ? WHERE id = ?").run(state, work);
      expect((await call(`${prefix}/prepare`, { workId: work, description: update })).status).toBe(409);
      expect((await call(`${prefix}/approve`, approve)).status).toBe(409);
    }
    edge.prepare("UPDATE spine_entities SET status = 'active' WHERE id = ?").run(work);
    edge.prepare("UPDATE entity_spine SET lifecycle_state = 'completed' WHERE entity_spine_id = ?").run(work);
    expect((await call(`${prefix}/approve`, approve)).status).toBe(409);
    edge.prepare("UPDATE entity_spine SET lifecycle_state = 'active' WHERE entity_spine_id = ?").run(work);
    for (const [field, value] of [["owner_user_id", "another-owner"], ["workspaceId", "another-workspace"]]) {
      edge.prepare("UPDATE spine_entities SET metadata = json_set(metadata, ?, ?) WHERE id = ?").run(`$.${field}`, value, work);
      expect((await call(`${prefix}/prepare`, { workId: work, description: update })).status).toBe(404);
      expect((await call(`${prefix}/approve`, approve)).status).toBe(404);
      expect((await call(resume)).status).toBe(404);
      edge.prepare("UPDATE spine_entities SET metadata = json_set(metadata, ?, ?) WHERE id = ?")
        .run(`$.${field}`, field === "owner_user_id" ? owner.actorId : owner.workspaceId, work);
    }
    expect(providerCalls).toEqual(["GET"]);
    const ownQueue = await readWorkspaceApprovals();
    expect(ownQueue.status).toBe(200);
    expect(await ownQueue.json()).toMatchObject({
      scope: { tenantId: owner.tenantId, workspaceId: owner.workspaceId },
      approvals: [{ kind: "personal_hubspot", work: { grantId, workId: work, planId } }],
      truncated: false,
    });
    const otherAdminQueue = await readWorkspaceApprovals({ ...owner, actorId: "other-admin" }, "Admin");
    expect(otherAdminQueue.status).toBe(200);
    const redactedQueue = await otherAdminQueue.json() as { approvals: Array<Record<string, unknown>> };
    expect(redactedQueue.approvals).toHaveLength(1);
    expect(Object.keys(redactedQueue.approvals[0]).sort()).toEqual(["expiresAt", "issuedAt", "kind"]);
    expect(redactedQueue.approvals[0].kind).toBe("personal_hubspot");
    const foreignQueue = await readWorkspaceApprovals({ ...owner, workspaceId: "other-workspace" });
    expect(await foreignQueue.json()).toMatchObject({ approvals: [] });
    expect((await readWorkspaceApprovals(owner, "Member")).status).toBe(403);

    expect(await (await call(resume)).json()).toMatchObject({ work: { id: work }, state: "pending", receipt: null });
    edge.prepare("UPDATE tenant_users SET role='Member' WHERE principal_id=?").run(owner.actorId);
    expect((await call(`${prefix}/approve`, approve, owner, "Member")).status).toBe(403);
    edge.prepare("UPDATE tenant_users SET role='Owner' WHERE principal_id=?").run(owner.actorId);
    expect(providerCalls).toEqual(["GET"]);

    // Gateway's Work check has already passed when dispatch preflight runs.
    // The later authority read must still veto completion or reassignment.
    for (const change of ["completed", "owner", "workspace"]) {
      beforePreflight = () => {
        if (change === "completed") edge.prepare("UPDATE spine_entities SET status = 'completed' WHERE id = ?").run(work);
        else edge.prepare("UPDATE spine_entities SET metadata = json_set(metadata, ?, 'foreign') WHERE id = ?")
          .run(change === "owner" ? "$.owner_user_id" : "$.workspaceId", work);
      };
      const denied = await call(`${prefix}/approve`, approve);
      expect(denied.status, await denied.clone().text()).toBe(403);
      expect(providerCalls).toEqual(["GET"]);
      expect(authority.prepare("SELECT count(*) AS count FROM approval_token_uses").get()).toEqual({ count: 0 });
      edge.prepare("UPDATE spine_entities SET status = 'active', metadata = json_set(metadata, '$.owner_user_id', ?, '$.workspaceId', ?) WHERE id = ?")
        .run(owner.actorId, owner.workspaceId, work);
    }

    const result = await call(`${prefix}/approve`, approve);
    expect(result.status, await result.clone().text()).toBe(200);
    const { receiptId } = await result.json() as { receiptId: string };
    expect((await waits.settled()).every(result => result.status === "fulfilled")).toBe(true);
    expect(providerCalls).toEqual(["GET", "PATCH", "GET"]);
    const executedQueue = await readWorkspaceApprovals();
    expect(executedQueue.status).toBe(200);
    expect(await executedQueue.json()).toMatchObject({ approvals: [] });
    expect(promotionMessages[0]).toMatchObject({ payload: { chain: { workId: work, reconciliationId: receiptId } } });

    const pendingResume = await call(resume);
    expect(await pendingResume.json()).toMatchObject({ state: "reconciled", continuityRunId: null });
    await normalizer.queue({ messages: [{ body: promotionMessages[0], ack, retry }] } as never, {
      ...pipelineEnv, DATABASE_URL: "postgres://fixture.invalid/spine",
    });
    expect(continuityRows).toHaveLength(1);

    // A fresh HTTP read joins the owned Work to its receipt and the Pipeline run.
    const resumed = await call(resume);
    expect(await resumed.json()).toMatchObject({ work: { id: work }, planId, state: "reconciled", receipt: { id: receiptId }, continuityRunId: continuityRows[0].run_id });
    expect((await call(resume, undefined, { ...owner, actorId: "other" })).status).toBe(404);
    expect((await call(`${prefix}/approve`, approve)).status).toBe(409);
    expect(providerCalls).toEqual(["GET", "PATCH", "GET"]);

    const pending = await call(`${prefix}/prepare`, { workId: work, description: "Another fixture update" });
    expect(pending.status, await pending.clone().text()).toBe(201);
    const other = await pending.json() as { planId: string; decisionId: string };
    misread = true;
    const divergent = await call(`${prefix}/approve`, { workId: work, planId: other.planId, decisionId: other.decisionId });
    expect(await divergent.json()).toMatchObject({ complete: false });
    expect(promotionMessages).toHaveLength(1);
    // A response-only receipt must not appear complete through the retained
    // personal resume path, which reads the persisted lifecycle state.
    misread = false;
    responseOnlyObservation = true;
    const responseOnlyPlan = await (await call(`${prefix}/prepare`, { workId: work, description: "Response-only evidence fixture" })).json() as { planId: string; decisionId: string };
    const unverified = await call(`${prefix}/approve`, { workId: work, planId: responseOnlyPlan.planId, decisionId: responseOnlyPlan.decisionId });
    expect(await unverified.json()).toMatchObject({ state: "provider_acknowledged", complete: false });
    const unverifiedResume = await call(`${prefix}/resume?workId=${work}&planId=${responseOnlyPlan.planId}`);
    expect(await unverifiedResume.json()).toMatchObject({ work: { id: work }, state: "provider_acknowledged", continuityRunId: null });
    expect(promotionMessages).toHaveLength(1);
    responseOnlyObservation = false;
    const beforeRevocation = await call(`${prefix}/prepare`, { workId: work, description: "Revoked before dispatch" });
    expect(beforeRevocation.status).toBe(201);
    const revokedPlan = await beforeRevocation.json() as { planId: string; decisionId: string };
    const providerCallCount = providerCalls.length;
    expect((await call(`${prefix}/revoke`, {})).status).toBe(200);
    expect((await call(`${prefix}/approve`, { workId: work, planId: revokedPlan.planId, decisionId: revokedPlan.decisionId })).status).toBe(404);
    expect((await call(`${prefix}/intake`, {})).status).toBe(404);
    expect(providerCalls).toHaveLength(providerCallCount);

    portal = 43;
    const nextGrant = await call("", { companyId: company });
    if (mode === "adopted") {
      expect(nextGrant.status).toBe(403);
      return;
    }
    expect(nextGrant.status).toBe(201);
    const secondId = (await nextGrant.json() as { grantId: string }).grantId;
    expect((await call(`/${secondId}/intake`, {})).status).toBe(202);
    await drainIntake();
    expect(edge.prepare("SELECT count(*) AS count FROM grow_data WHERE source_id = ?").get(company)).toEqual({ count: 2 });
    expect(companyRows).toMatchObject([
      { tenantId: owner.tenantId, sourceId: company },
      { tenantId: owner.tenantId, sourceId: company },
    ]);
    expect(companyRows[0].canonicalId).not.toBe(companyRows[1].canonicalId);
  } finally {
    edge.close();
    authority.close();
  }
});

it("applies the existing Work projection migration twice over owner tables and preserves created Work", async () => {
  const raw = new DatabaseSync(":memory:");
  try {
    initializeWorkStore(raw);
    const response = await createOwnedWork(raw);
    expect(response.status, await response.clone().text()).toBe(201);
    const { work } = await response.json() as { work: { id: string } };
    raw.exec(migration("034_entity_spine_projection"));
    expect(raw.prepare("SELECT entity_spine_id, primary_workspace_id, owner_user_id FROM entity_spine").get())
      .toEqual({ entity_spine_id: work.id, primary_workspace_id: owner.workspaceId, owner_user_id: owner.actorId });
    expect(raw.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    expect(raw.prepare("PRAGMA foreign_key_list(entity_spine)").all()).toEqual(expect.arrayContaining([
      expect.objectContaining({ table: "tenants", from: "tenant_id", to: "id" }),
      expect.objectContaining({ table: "workspaces", from: "primary_workspace_id", to: "id" }),
    ]));
  } finally { raw.close(); }
});

it("rolls back both Work projections when the workspace foreign key fails", async () => {
  const raw = new DatabaseSync(":memory:");
  const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
  try {
    initializeWorkStore(raw);
    const response = await createOwnedWork(raw, "missing-workspace");
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ error: "WORK_CREATE_FAILED" });
    expect(raw.prepare("SELECT count(*) AS count FROM spine_entities").get()).toEqual({ count: 0 });
    expect(raw.prepare("SELECT count(*) AS count FROM entity_spine").get()).toEqual({ count: 0 });
  } finally { log.mockRestore(); raw.close(); }
});
