const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as
  | (typeof import("node:sqlite"))["DatabaseSync"]
  | undefined;
import { describe, expect, it } from "vitest";
import type { DatabaseSync as SqliteDatabase } from "node:sqlite";
import {
  BASE_WORKBENCH_MODULES,
  BASE_WORKBENCH_VERSION,
  buildEntryDecision,
  entryDomainFields,
  computeWorkbenchState,
  contextEmptyStateResponse,
  ensureBaseWorkbench,
  resolveWorkbenchState,
  routeManualWorkRequest,
  type EntryDb,
} from "./universal-entry";
import { resolveRequestedDomain } from "@spineworkspace/workbench-config";

/**
 * Universal entry model, Phase 1. DDL mirrors `sqlite_master` on the TEST-lane
 * D1 (integratewise-spine-test, 2026-10-06), including NOT NULL / CHECK
 * constraints, so silent INSERT failures would show up here.
 */
const DDL = `
CREATE TABLE tenant_users (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, principal_id TEXT NOT NULL,
  email TEXT NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', status TEXT NOT NULL DEFAULT 'active',
  metadata TEXT NOT NULL DEFAULT '{}', created_at TEXT, updated_at TEXT,
  UNIQUE(tenant_id, principal_id), UNIQUE(tenant_id, email));
CREATE TABLE workspaces (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'production', settings TEXT NOT NULL DEFAULT '{}', created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE spine_entities (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, entity_type TEXT NOT NULL, name TEXT NOT NULL,
  status TEXT DEFAULT 'active', metadata TEXT, source_tool TEXT, source_id TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP, data TEXT, source TEXT);
CREATE TABLE active_work_context (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, context_id TEXT NOT NULL, role TEXT NOT NULL,
  department TEXT, route TEXT NOT NULL, view_id TEXT NOT NULL, context_type TEXT, entity_type TEXT, entity_id TEXT, work_id TEXT,
  event_type TEXT NOT NULL, event_id TEXT NOT NULL, occurred_at TEXT NOT NULL, correlation_id TEXT, metadata TEXT NOT NULL DEFAULT '{}',
  updated_at TEXT NOT NULL, expires_at TEXT NOT NULL, PRIMARY KEY (tenant_id, user_id));
CREATE TABLE tenant_integrations (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, provider_config_key TEXT NOT NULL,
  nango_connection_id TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active', created_by TEXT, workspace_id TEXT,
  metadata TEXT DEFAULT '{}', created_at TEXT NOT NULL DEFAULT (datetime('now')), updated_at TEXT NOT NULL DEFAULT (datetime('now')));
CREATE TABLE entity_spine (entity_spine_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, canonical_type TEXT NOT NULL,
  canonical_key TEXT NOT NULL, display_label TEXT NOT NULL, lifecycle_state TEXT, owner_user_id TEXT, primary_workspace_id TEXT,
  attributes_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(attributes_json)),
  classifications_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(classifications_json)),
  source_summary_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_summary_json)),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, deleted_at TEXT, UNIQUE (tenant_id, canonical_type, canonical_key));
CREATE TABLE tenant_view_registry (tenant_id TEXT NOT NULL, view_id TEXT NOT NULL, view_version INTEGER NOT NULL DEFAULT 1,
  package_id TEXT NOT NULL, department_key TEXT NOT NULL, view_name TEXT NOT NULL, ui_pattern TEXT NOT NULL, root_entity_type TEXT,
  route_template TEXT NOT NULL,
  accepted_anchor_types_json TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(accepted_anchor_types_json)),
  data_contract_json TEXT NOT NULL CHECK (json_valid(data_contract_json)),
  projection_query_json TEXT NOT NULL CHECK (json_valid(projection_query_json)),
  fetch_plan_json TEXT NOT NULL CHECK (json_valid(fetch_plan_json)),
  field_projection_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(field_projection_json)),
  action_projection_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(action_projection_json)),
  memory_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(memory_policy_json)),
  evidence_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(evidence_policy_json)),
  cache_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(cache_policy_json)),
  freshness_policy_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(freshness_policy_json)),
  status TEXT NOT NULL DEFAULT 'active', created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (tenant_id, view_id, view_version));
CREATE TABLE source_links (source_link_id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL,
  entity_spine_id TEXT REFERENCES entity_spine(entity_spine_id) ON DELETE CASCADE, parent_source_link_id TEXT,
  source_type TEXT NOT NULL, source_layer TEXT NOT NULL, source_ref TEXT NOT NULL, source_chunk_ref TEXT, source_page_ref TEXT,
  source_timestamp_ref TEXT, link_reason TEXT NOT NULL, relevance_confidence REAL, linked_by TEXT NOT NULL, linked_by_user_id TEXT,
  approved_by_user_id TEXT, approval_id TEXT, is_primary INTEGER NOT NULL DEFAULT 0 CHECK (is_primary IN (0,1)),
  display_label TEXT NOT NULL, thumbnail_url TEXT, preview_text TEXT,
  source_metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(source_metadata_json)), created_at TEXT NOT NULL, expires_at TEXT);
`;

type Param = string | number | null;
function d1(): { raw: SqliteDatabase; db: EntryDb } {
  if (!DatabaseSync) throw new Error("node:sqlite is unavailable");
  const raw = new DatabaseSync(":memory:");
  raw.exec(DDL);
  // D1 accepts ?1-style and bare ? placeholders; node:sqlite needs one binding per ?N name.
  const normalize = (sql: string, params: Param[]): [string, Param[]] => {
    if (!/\?\d/.test(sql)) return [sql, params];
    const out: Param[] = [];
    const text = sql.replace(/\?(\d+)/g, (_, n) => {
      out.push(params[Number(n) - 1] ?? null);
      return "?";
    });
    return [text, out];
  };
  const stmt = (sql: string, params: Param[] = []): any => ({
    bind: (...args: unknown[]) => stmt(sql, args as Param[]),
    async first() {
      const [s, p] = normalize(sql, params);
      return (raw.prepare(s).get(...p) as unknown) ?? null;
    },
    async all() {
      const [s, p] = normalize(sql, params);
      return { results: raw.prepare(s).all(...p) };
    },
    async run() {
      const [s, p] = normalize(sql, params);
      return raw.prepare(s).run(...p);
    },
  });
  return {
    raw,
    db: {
      prepare: (sql: string) => stmt(sql),
      async batch(statements: any[]) {
        raw.exec("BEGIN");
        try {
          for (const s of statements) await s.run();
          raw.exec("COMMIT");
        } catch (e) {
          raw.exec("ROLLBACK");
          throw e;
        }
      },
    },
  };
}

const NEW = { tenantId: "tenant-u3new", workspaceId: "ws-tenant-u3new", principalId: "U3new" };
const DEMO = { tenantId: "tenant-demo-uat-acme", workspaceId: "ws-tenant-demo-uat-acme", principalId: "U3KIod3J" };
const NOW = "2026-10-06T03:00:00.000Z";

function seedNewWorkspace(raw: SqliteDatabase) {
  raw.prepare("INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role) VALUES (?, ?, ?, ?, ?, 'owner')").run(
    NEW.principalId, NEW.tenantId, NEW.principalId, "new@example.test", "new");
  raw.prepare("INSERT INTO workspaces (id, tenant_id, name, created_at, updated_at) VALUES (?, ?, 'Primary', ?, ?)").run(
    NEW.workspaceId, NEW.tenantId, NOW, NOW);
}

function seedDemo(raw: SqliteDatabase) {
  raw.prepare("INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role) VALUES (?, ?, ?, ?, ?, 'owner')").run(
    DEMO.principalId, DEMO.tenantId, DEMO.principalId, "owner@demo-uat-acme.example", "Demo");
  raw.prepare("INSERT INTO spine_entities (id, tenant_id, entity_type, name, metadata) VALUES ('demo-uat-acme-acct-northwind', ?, 'account', 'Northwind Logistics (DEMO)', '{}')").run(DEMO.tenantId);
  raw.prepare(`INSERT INTO active_work_context (tenant_id, user_id, context_id, role, route, view_id, entity_id, work_id, event_type, event_id, occurred_at, updated_at, expires_at)
    VALUES (?, ?, 'ctx', 'owner', '/workspace/work/account-success/accounts', 'accounts', 'demo-uat-acme-acct-northwind', 'demo-uat-acme-work-save', 'entity_focus_set', 'e', ?, ?, '2099-01-01T00:00:00.000Z')`).run(
    DEMO.tenantId, DEMO.principalId, NOW, NOW);
}

const req = (method: string, body?: unknown, path = "/api/v1/work") =>
  new Request(`https://gateway.test.spineworkspace.com${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });

describe.skipIf(!DatabaseSync)("computeWorkbenchState", () => {
  it("derives Phase 1 states from existing data only", () => {
    expect(computeWorkbenchState({ entities: 0, work: 0, connections: 0, degradedConnections: 0 })).toBe("new_workspace");
    expect(computeWorkbenchState({ entities: 0, work: 0, connections: 1, degradedConnections: 0 })).toBe("awaiting_source");
    expect(computeWorkbenchState({ entities: 0, work: 2, connections: 0, degradedConnections: 0 })).toBe("unpopulated");
    expect(computeWorkbenchState({ entities: 5, work: 1, connections: 0, degradedConnections: 0 })).toBe("partially_populated");
    expect(computeWorkbenchState({ entities: 5, work: 1, connections: 2, degradedConnections: 0 })).toBe("active");
    expect(computeWorkbenchState({ entities: 5, work: 1, connections: 2, degradedConnections: 1 })).toBe("degraded");
  });
});

describe.skipIf(!DatabaseSync)("Base Workbench provisioning", () => {
  it("registers the my-work view contract and a workspace marker, idempotently", async () => {
    const { raw, db } = d1();
    seedNewWorkspace(raw);
    expect(await ensureBaseWorkbench(db, NEW.tenantId, NEW.workspaceId, NOW)).toEqual({ provisioned: true });
    expect(await ensureBaseWorkbench(db, NEW.tenantId, NEW.workspaceId, NOW)).toEqual({ provisioned: true });
    const rows = raw.prepare("SELECT view_id, package_id, accepted_anchor_types_json FROM tenant_view_registry WHERE tenant_id = ?").all(NEW.tenantId);
    expect(rows).toEqual([{ view_id: "my-work", package_id: "base-workbench", accepted_anchor_types_json: '["work","task"]' }]);
    const ws = raw.prepare("SELECT settings FROM workspaces WHERE id = ?").get(NEW.workspaceId) as { settings: string };
    const marker = JSON.parse(ws.settings).base_workbench;
    expect(marker.version).toBe(BASE_WORKBENCH_VERSION);
    expect(marker.modules).toEqual([...BASE_WORKBENCH_MODULES]);
    expect(marker.groups.map((g: { id: string }) => g.id)).toEqual([
      "home",
      "my-work",
      "communications",
      "personal",
      "work",
      "platform",
      "administration",
    ]);
    expect(marker.groups.find((g: { id: string }) => g.id === "work").items).toEqual(["all-work"]);
    expect(marker.provisioned_at).toBe(NOW);
  });

  it("upgrades a v1 flat-module marker to the grouped shell, keeping provisioned_at", async () => {
    const { raw, db } = d1();
    seedNewWorkspace(raw);
    raw
      .prepare("UPDATE workspaces SET settings = ? WHERE id = ?")
      .run(
        JSON.stringify({
          keep: true,
          base_workbench: { version: "base-workbench.v1", modules: ["home", "twin"], provisioned_at: "2026-10-01T00:00:00.000Z" },
        }),
        NEW.workspaceId
      );
    await ensureBaseWorkbench(db, NEW.tenantId, NEW.workspaceId, NOW);
    const settings = JSON.parse(
      (raw.prepare("SELECT settings FROM workspaces WHERE id = ?").get(NEW.workspaceId) as { settings: string }).settings
    );
    expect(settings.keep).toBe(true);
    expect(settings.base_workbench.version).toBe(BASE_WORKBENCH_VERSION);
    expect(settings.base_workbench.groups).toHaveLength(7);
    expect(settings.base_workbench.provisioned_at).toBe("2026-10-01T00:00:00.000Z");
  });

  it("provisions Base Workbench for any tenant, including Customer Zero", async () => {
    const { raw, db } = d1();
    expect(await ensureBaseWorkbench(db, "iw-customer-zero", "anything", NOW)).toEqual({ provisioned: true });
    expect(raw.prepare("SELECT count(*) AS n FROM tenant_view_registry WHERE tenant_id = 'iw-customer-zero'").get()).toEqual({
      n: 1,
    });
  });
});

describe.skipIf(!DatabaseSync)("Manual Work before any connector", () => {
  const owner = { tenantId: NEW.tenantId, principalId: NEW.principalId, role: "owner", workspaceId: NEW.workspaceId };

  it("new workspace: empty My Work is 200 + new_workspace, then created Work appears and state becomes unpopulated", async () => {
    const { raw, db } = d1();
    seedNewWorkspace(raw);
    const empty = await routeManualWorkRequest(req("GET"), db, owner);
    expect(empty.status).toBe(200);
    const emptyBody = (await empty.json()) as any;
    expect(emptyBody).toMatchObject({ items: [], total: 0, workbench_state: "new_workspace", empty: true });
    expect(emptyBody.next_actions).toContain("create_work");

    const created = await routeManualWorkRequest(
      req("POST", { title: "Launch pilot", objective: "First customer live", due_date: "2026-11-01", note: "Kickoff notes" }),
      db,
      owner
    );
    expect(created.status).toBe(201);
    const createdBody = (await created.json()) as any;
    expect(createdBody.work).toMatchObject({ title: "Launch pilot", objective: "First customer live", due_date: "2026-11-01", owner_id: NEW.principalId, workspace_id: NEW.workspaceId, source: "manual" });
    expect(createdBody.note_linked).toBe(true);
    expect(createdBody.continuity_set).toBe(true);

    const list = (await (await routeManualWorkRequest(req("GET"), db, owner)).json()) as any;
    expect(list.items.map((i: any) => i.id)).toEqual([createdBody.work.id]);
    expect(list.workbench_state).toBe("unpopulated");

    const spine = raw.prepare("SELECT canonical_type, primary_workspace_id, attributes_json FROM entity_spine WHERE entity_spine_id = ?").get(createdBody.work.id) as any;
    expect(spine.canonical_type).toBe("work");
    expect(JSON.parse(spine.attributes_json)).toMatchObject({ workspaceId: NEW.workspaceId, ownerUserId: NEW.principalId });
    const ctx = raw.prepare("SELECT work_id, view_id FROM active_work_context WHERE tenant_id = ? AND user_id = ?").get(NEW.tenantId, NEW.principalId);
    expect(ctx).toEqual({ work_id: createdBody.work.id, view_id: "my-work" });
  });

  it("does not hijack an existing live focus (demo owner keeps Northwind)", async () => {
    const { raw, db } = d1();
    seedDemo(raw);
    const res = await routeManualWorkRequest(req("POST", { title: "Extra" }), db, {
      tenantId: DEMO.tenantId, principalId: DEMO.principalId, role: "owner", workspaceId: DEMO.workspaceId,
    });
    expect(res.status).toBe(201);
    const ctx = raw.prepare("SELECT entity_id, work_id FROM active_work_context WHERE tenant_id = ?").get(DEMO.tenantId);
    expect(ctx).toEqual({ entity_id: "demo-uat-acme-acct-northwind", work_id: "demo-uat-acme-work-save" });
  });

  it("keeps real denials and validation", async () => {
    const { raw, db } = d1();
    seedNewWorkspace(raw);
    expect((await routeManualWorkRequest(req("POST", { title: "x" }), db, { ...owner, role: "member" })).status).toBe(403);
    // Any tenant without a workspace stays 409 — workspace is not invented.
    expect((await routeManualWorkRequest(req("POST", { title: "x" }), db, { ...owner, tenantId: "iw-customer-zero", workspaceId: null })).status).toBe(409);
    expect((await routeManualWorkRequest(req("POST", { objective: "no title" }), db, owner)).status).toBe(400);
    expect((await routeManualWorkRequest(req("POST", { title: "x", due_date: "tomorrow" }), db, owner)).status).toBe(400);
    // Owner from another tenant is indistinguishable from a non-existent one.
    raw.prepare("INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role) VALUES ('other', 'tenant-other', 'other', 'o@x.test', 'o', 'owner')").run();
    const foreign = await routeManualWorkRequest(req("POST", { title: "x", owner_id: "other" }), db, owner);
    const missing = await routeManualWorkRequest(req("POST", { title: "x", owner_id: "nobody" }), db, owner);
    expect([foreign.status, await foreign.text()]).toEqual([missing.status, await missing.text()]);
    expect(raw.prepare("SELECT count(*) AS n FROM spine_entities").get()).toEqual({ n: 0 });
  });

  it("cannot assign Work to a foreign principal through a colliding membership id", async () => {
    const { raw, db } = d1();
    seedNewWorkspace(raw);
    const requestedOwner = "requested-owner";
    raw.prepare(`INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role)
      VALUES (?, ?, 'foreign-principal', 'foreign@example.test', 'Foreign', 'member')`)
      .run(requestedOwner, NEW.tenantId);

    const rejected = await routeManualWorkRequest(req("POST", { title: "Assigned work", owner_id: requestedOwner }), db, owner);
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toEqual({ error: "OWNER_NOT_A_MEMBER" });
    expect(raw.prepare("SELECT count(*) AS n FROM spine_entities WHERE entity_type = 'work'").get()).toEqual({ n: 0 });
    expect(raw.prepare("SELECT count(*) AS n FROM entity_spine").get()).toEqual({ n: 0 });

    raw.prepare(`INSERT INTO tenant_users (id, tenant_id, principal_id, email, name, role)
      VALUES ('member-requested-owner', ?, ?, 'requested@example.test', 'Requested', 'member')`)
      .run(NEW.tenantId, requestedOwner);
    const created = await routeManualWorkRequest(req("POST", { title: "Assigned work", owner_id: requestedOwner }), db, owner);
    expect(created.status).toBe(201);
    expect((await created.json()) as { work: { owner_id: string } }).toMatchObject({ work: { owner_id: requestedOwner } });
    expect(raw.prepare("SELECT owner_user_id FROM entity_spine").get()).toEqual({ owner_user_id: requestedOwner });
  });

  it("members only see their own Work; tenants never see each other's", async () => {
    const { raw, db } = d1();
    seedNewWorkspace(raw);
    seedDemo(raw);
    await routeManualWorkRequest(req("POST", { title: "Mine" }), db, owner);
    const demoList = (await (await routeManualWorkRequest(req("GET", undefined, "/api/v1/work?scope=all"), db, {
      tenantId: DEMO.tenantId, principalId: DEMO.principalId, role: "owner", workspaceId: DEMO.workspaceId,
    })).json()) as any;
    expect(demoList.items.map((i: any) => i.title)).not.toContain("Mine");
  });
});

describe.skipIf(!DatabaseSync)("Context Assembly empty state", () => {
  const upstream = (status: number, error: string) =>
    new Response(JSON.stringify({ error }), { status, headers: { "content-type": "application/json" } });

  it("turns 'view not provisioned' and 'nothing for this selection' into 200 + state", async () => {
    for (const [code, reason] of [["PROJECTION_NOT_FOUND", "view_not_provisioned"], ["ENTITY_NOT_ACCESSIBLE", "no_context_for_selection"]]) {
      const res = await contextEmptyStateResponse(upstream(404, code), async () => "new_workspace");
      expect(res.status).toBe(200);
      const body = (await res.json()) as any;
      expect(body).toMatchObject({ state: "new_workspace", empty: true, reason, entity: null, relatedEntities: [] });
      expect(body.next_actions).toContain("create_work");
    }
  });

  it("passes authorization denials and unrelated 404s through unchanged", async () => {
    for (const [status, code] of [[403, "PROJECTION_FORBIDDEN"], [403, "CONTEXT_FORBIDDEN"], [403, "TENANT_MISMATCH"], [403, "CONTEXT_AUTHORITY_MISMATCH"], [404, "TENANT_NOT_FOUND"], [401, "GATEWAY_ASSERTION_INVALID"]] as const) {
      const res = await contextEmptyStateResponse(upstream(status, code), async () => "new_workspace");
      expect(res.status).toBe(status);
      expect(((await res.json()) as any).error).toBe(code);
    }
  });
});

describe.skipIf(!DatabaseSync)("Entry decision", () => {
  it("no membership ⇒ onboard (200 body, no tenant inferred)", async () => {
    const { db } = d1();
    const entry = await buildEntryDecision(db, {
      principalId: "U-fresh", email: "fresh@example.test", identityKind: "human", hostAdapter: null,
      activeTenantId: null, activeWorkspaceId: null, role: null,
    });
    expect(entry).toMatchObject({ decision: "onboard", memberships: [], active_tenant: null, workbench_state: null, next_actions: ["onboard"] });
  });

  it("new workspace ⇒ resume with new_workspace and Base Workbench", async () => {
    const { raw, db } = d1();
    seedNewWorkspace(raw);
    await ensureBaseWorkbench(db, NEW.tenantId, NEW.workspaceId, NOW);
    const entry = await buildEntryDecision(db, {
      principalId: NEW.principalId, email: "new@example.test", identityKind: "human", hostAdapter: null,
      activeTenantId: NEW.tenantId, activeWorkspaceId: NEW.workspaceId, role: "owner",
    });
    expect(entry).toMatchObject({
      decision: "resume", active_tenant: NEW.tenantId, active_workspace: NEW.workspaceId, role: "owner",
      workbench_state: "new_workspace", connections_count: 0, continuity: null,
      memberships: [{ tenant_id: NEW.tenantId, role: "owner", status: "active", matched_by: "principal" }],
    });
    expect(entry.base_workbench.provisioned).toBe(true);
    // Grouped canonical shell: Work shows Base Work for a brand-new workspace.
    expect(entry.base_workbench.version).toBe(BASE_WORKBENCH_VERSION);
    expect(entry.base_workbench.groups.map((g) => g.label)).toEqual([
      "Home",
      "My Work",
      "Communications",
      "Personal",
      "Work",
      "Platform",
      "Administration",
    ]);
    const work = entry.base_workbench.groups.find((g) => g.id === "work");
    expect(work?.adaptive).toBe(true);
    expect(work?.items.map((i) => i.id)).toEqual(["all-work"]);
    expect(entry.base_workbench.modules).toEqual([...BASE_WORKBENCH_MODULES]);
  });

  it("demo owner resumes into Northwind (continuity)", async () => {
    const { raw, db } = d1();
    seedDemo(raw);
    const entry = await buildEntryDecision(
      db,
      { principalId: DEMO.principalId, email: "owner@demo-uat-acme.example", identityKind: "human", hostAdapter: null,
        activeTenantId: DEMO.tenantId, activeWorkspaceId: DEMO.workspaceId, role: "owner" },
      async () => ({ activated: false, manifest_version: null })
    );
    expect(entry.decision).toBe("resume");
    expect(entry.workbench_state).toBe("partially_populated");
    expect(entry.continuity).toMatchObject({ active_entity_id: "demo-uat-acme-acct-northwind", active_work_id: "demo-uat-acme-work-save" });
  });

  it("continuity resolves via email when JWT sub differs from stored user_id (Descope bind)", async () => {
    const { raw, db } = d1();
    seedDemo(raw);
    raw.prepare("UPDATE tenant_users SET id = ? WHERE tenant_id = ?").run(DEMO.principalId, DEMO.tenantId);
    raw.prepare("UPDATE active_work_context SET user_id = ? WHERE tenant_id = ?").run(DEMO.principalId, DEMO.tenantId);
    const entry = await buildEntryDecision(db, {
      principalId: "demo-uat-acme",
      email: "owner@demo-uat-acme.example",
      identityKind: "human",
      hostAdapter: null,
      activeTenantId: DEMO.tenantId,
      activeWorkspaceId: DEMO.workspaceId,
      role: "owner",
    });
    expect(entry.continuity).toMatchObject({
      active_entity_id: "demo-uat-acme-acct-northwind",
      active_work_id: "demo-uat-acme-work-save",
    });
  });

  it("workbench state helper tolerates a missing store", async () => {
    expect(await resolveWorkbenchState(undefined, "t")).toEqual({ state: null, counts: null });
  });
});

describe.skipIf(!DatabaseSync)("entry domain fields (product topology: a domain is a request, One Access decides)", () => {
  const base = {
    principalId: "U-1",
    email: "",
    identityKind: "human" as const,
    hostAdapter: null,
    activeWorkspaceId: null,
  };

  it("reports the requested domain and the role's allowed domains", async () => {
    const entry = await buildEntryDecision(undefined, {
      ...base,
      activeTenantId: "tenant-x",
      role: "owner",
      requestedDomain: resolveRequestedDomain({ header: "account-success" }),
    });
    expect(entry.requested_domain).toBe("account-success");
    expect(entry.requested_domain_permitted).toBe(true);
    expect(entry.allowed_domains).toContain("account-success");
  });

  it("an ungranted domain is reported as not permitted and never added to allowed_domains", async () => {
    const entry = await buildEntryDecision(undefined, {
      ...base,
      activeTenantId: "tenant-x",
      role: "member",
      requestedDomain: resolveRequestedDomain({ param: "technical-account-success" }),
    });
    expect(entry.requested_domain).toBe("technical-account-success");
    expect(entry.requested_domain_permitted).toBe(false);
    expect(entry.allowed_domains).not.toContain("technical-account-success");
  });

  it("members get only their grants; no tenant ⇒ no domains", async () => {
    const member = await buildEntryDecision(undefined, { ...base, activeTenantId: "tenant-x", role: "member" });
    expect(member.allowed_domains).toEqual(["account-success", "personal"]);
    expect(member.requested_domain).toBeNull();
    expect(member.requested_domain_permitted).toBeNull();

    const fresh = await buildEntryDecision(undefined, {
      ...base,
      activeTenantId: null,
      role: null,
      requestedDomain: resolveRequestedDomain({ header: "sales" }),
    });
    expect(fresh.decision).toBe("onboard");
    expect(fresh.allowed_domains).toEqual([]);
    expect(fresh.requested_domain_permitted).toBe(false);
  });

  it("entryDomainFields is pure over role + request", () => {
    expect(
      entryDomainFields({ activeTenantId: "t", role: "member", requestedDomain: resolveRequestedDomain({ param: "sales" }) })
    ).toEqual({
      requested_domain: "sales",
      requested_domain_class: "work",
      requested_domain_permitted: false,
      allowed_domains: ["account-success", "personal"],
    });
  });

  it("a saved work role cannot widen the verified membership's domain grant", () => {
    expect(entryDomainFields({
      activeTenantId: "t", role: "member",
      membershipMetadata: { work_profile: { role: "sales-rep" } },
      requestedDomain: resolveRequestedDomain({ param: "sales" }),
    })).toMatchObject({ allowed_domains: ["personal"], requested_domain_permitted: false });
  });

  it("internal-only domains are never permitted for customer tenants", () => {
    const brandstore = resolveRequestedDomain({ param: "brandstore" });
    expect(entryDomainFields({ activeTenantId: "t", role: "owner", requestedDomain: brandstore })).toMatchObject({
      requested_domain: "brandstore",
      requested_domain_class: "internal",
      requested_domain_permitted: false,
    });
    const owner = entryDomainFields({ activeTenantId: "t", role: "owner" });
    expect(owner.allowed_domains).not.toContain("brandstore");
    expect(owner.allowed_domains).not.toContain("orgmemory");
  });
});
