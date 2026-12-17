import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ActiveContextBundle } from "@spineworkspace/context-contracts";
import {
  digestContextRequestBody,
  signContextGatewayAssertion,
  type ContextGatewayAssertionClaim,
} from "@spineworkspace/context-contracts";

vi.mock("cloudflare:workers", () => ({
  DurableObject: class {
    protected ctx: unknown;
    protected env: unknown;

    constructor(ctx: unknown, env: unknown) {
      this.ctx = ctx;
      this.env = env;
    }
  },
}));

import type { AuthorizedContextFetchRequest, TrustedContextIdentity } from "./request-validator.js";
import type { ContextPlan } from "./context-plan.js";
import contextFetchWorker, {
  ContextMemoryDO,
  applyContextInvalidation,
  createContextFetchService,
  createD1ContextFetchPorts,
  recordContextAssemblyTrace,
  type Env as ContextFetchAdapterEnv,
} from "./index.js";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DatabaseSync = process.getBuiltinModule("node:sqlite")?.DatabaseSync as typeof import("node:sqlite").DatabaseSync;

// Schema under test is the shipped migration set — never a hand-written
// subset — so migration-vs-code drift fails here instead of in prod D1.
const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "migrations");

/** D1 uses ?1 indexed placeholders (repeatable); node:sqlite needs positional ? expansion. */
function sqliteParamsForD1(
  sql: string,
  params: import("node:sqlite").SQLInputValue[]
): { sql: string; params: import("node:sqlite").SQLInputValue[] } {
  const expanded: import("node:sqlite").SQLInputValue[] = [];
  const normalized = sql.replace(/\?(\d+)/g, (_, index: string) => {
    expanded.push(params[Number(index) - 1]);
    return "?";
  });
  if (expanded.length === 0) {
    return { sql, params };
  }
  return { sql: normalized, params: expanded };
}

function makeD1(
  db: InstanceType<typeof DatabaseSync>,
  options: { failSql?: RegExp } = {}
): D1Database {
  return {
    prepare(sql: string) {
      let params: import("node:sqlite").SQLInputValue[] = [];
      const statement = {
        bind(...values: unknown[]) {
          params = values as import("node:sqlite").SQLInputValue[];
          return statement;
        },
        async first<T>() {
          const { sql: execSql, params: execParams } = sqliteParamsForD1(sql, params);
          return (db.prepare(execSql).get(...execParams) ?? null) as T | null;
        },
        async all<T>() {
          const { sql: execSql, params: execParams } = sqliteParamsForD1(sql, params);
          return {
            results: db.prepare(execSql).all(...execParams) as T[],
            success: true,
            meta: {},
          };
        },
        async run() {
          if (options.failSql?.test(sql)) throw new Error("sensitive adapter write failure");
          const { sql: execSql, params: execParams } = sqliteParamsForD1(sql, params);
          db.prepare(execSql).run(...execParams);
          return { success: true, meta: {} };
        },
      };
      return statement;
    },
    async batch(statements: D1PreparedStatement[]) {
      db.exec("BEGIN");
      try {
        const results = [];
        for (const statement of statements) results.push(await statement.run());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
}

type HotMemoryScope = "session" | "user" | "work";

function hotMemoryEntry(memoryId: string): Record<string, unknown> {
  return {
    memory_id: memoryId,
    summary: `${memoryId} summary`,
    source_refs: [`event:${memoryId}`],
    updated_at: "2026-08-09T00:00:00.000Z",
  };
}

function realMemoryNamespace(
  db: InstanceType<typeof DatabaseSync>,
  seeds: Record<string, { scope: HotMemoryScope; memoryId: string }>
): DurableObjectNamespace<ContextMemoryDO> {
  const objects = new Map<string, ContextMemoryDO>();
  return {
    idFromName(name: string) {
      return name as unknown as DurableObjectId;
    },
    get(id: DurableObjectId) {
      const name = String(id);
      let durable = objects.get(name);
      if (!durable) {
        const values = new Map<string, unknown>();
        const seed = seeds[name];
        if (seed) values.set(`${seed.scope}:entries`, [hotMemoryEntry(seed.memoryId)]);
        const storage = {
          async get<T>(key: string): Promise<T | undefined> {
            const value = values.get(key);
            return value === undefined ? undefined : (structuredClone(value) as T);
          },
          async put(key: string, value: unknown): Promise<void> {
            values.set(key, structuredClone(value));
          },
          async transaction<T>(callback: (transaction: DurableObjectTransaction) => Promise<T>) {
            return callback(storage as unknown as DurableObjectTransaction);
          },
        };
        durable = new ContextMemoryDO({ storage } as unknown as DurableObjectState, {
          DB: makeD1(db),
        });
        objects.set(name, durable);
      }
      return {
        fetch(input: RequestInfo | URL, init?: RequestInit) {
          return durable.fetch(input instanceof Request ? input : new Request(input, init));
        },
      };
    },
  } as unknown as DurableObjectNamespace<ContextMemoryDO>;
}

function formedBundle(): ActiveContextBundle {
  const anchor = {
    canonicalId: "account-a",
    canonicalType: "account",
    lifecycleState: "active",
    externalIdentities: [],
    provenance: [],
    freshness: 1,
    evidence: [],
    knownRelationships: [],
    unresolvedLinks: [],
    uncertainties: [],
  };
  const entityContext = {
    anchor,
    resolvedRelatedEntities: [],
    coverage: 1,
    freshness: 1,
    confidence: 1,
    evidence: [],
    provenance: [],
    knownRelationships: [],
    unresolvedLinks: [],
    uncertainties: [],
  };
  const formation = {
    state: "formed" as const,
    anchorEntityId: "account-a",
    resolvedRelatedEntityCount: 0,
    requiredRelationshipGroups: [],
    satisfiedRelationshipGroups: [],
    missingRelationshipGroups: [],
    requiredRelationshipClasses: [],
    satisfiedRelationshipClasses: [],
    missingRelationshipClasses: [],
    unresolvedLinks: [],
    uncertainties: [],
    coverage: 1,
    freshness: 1,
    confidence: 1,
    evidenceCount: 1,
    evaluatedAt: "2026-08-09T00:00:00.000Z",
    policyVersion: "1",
  };
  return {
    contextId: "context-atomic",
    tenantId: "tenant-a",
    principal: {
      principalId: "principal-a",
      sessionId: "session-a",
      roles: ["admin"],
      permissions: ["context:read"],
    },
    projection: {
      projectionId: "accounts",
      viewId: "accounts",
      requestedScopes: ["entity", "entity360"],
      relationshipTraversal: { requested: 0, applied: 0, maximum: 0 },
    },
    selection: { entityId: "account-a", entityType: "account", fields: {} },
    entityContext,
    entity360: { entityContext, formation },
    formation,
    knowledge: { items: [], completeness: "none", missingSources: [] },
    memory: { session: [], user: [], work: [], entity: [], organization: [] },
    evidence: { items: [], aiOutputs: [] },
    capabilities: [],
    policy: {
      policyId: "policy-1",
      version: "1",
      evaluatedAt: "2026-08-09T00:00:00.000Z",
      maximumRelationshipDepth: 0,
      redactedFields: [],
      allowDegradedEntity360: false,
      allowedScopes: ["entity", "entity360"],
    },
    freshness: { status: "live", sources: [] },
    uncertainty: { items: [], unresolvedLinkCount: 0 },
    returnState: { route: "/accounts" },
    assemblyIntent: { purpose: "context_assembly" },
    receipt: {
      configSha: null,
      configAuthority: "unknown",
      policyId: "policy-1",
      policyVersion: "1",
      assembledAt: "2026-08-09T00:00:00.000Z",
      sourceRefs: [],
    },
    expiresAt: "2099-01-01T00:00:00.000Z",
  };
}

const workerBody = JSON.stringify({
  projection: { projectionId: "accounts", viewId: "accounts" },
  selection: { entityId: "account-a", entityType: "account" },
  requestedScopes: ["entity"],
  relationshipDepth: 0,
  returnState: { route: "/accounts" },
});

async function signedWorkerRequest(
  overrides: Partial<ContextGatewayAssertionClaim> = {},
  options: { body?: string; requestPath?: string; requestMethod?: string } = {}
): Promise<Request> {
  const now = Math.floor(Date.now() / 1000);
  const body = options.body ?? workerBody;
  const requestPath = options.requestPath ?? "/v1/tenants/tenant-a/context:fetch";
  const claim: ContextGatewayAssertionClaim = {
    version: "context-gateway.v1",
    nonce: crypto.randomUUID(),
    issuedAt: now,
    expiresAt: now + 30,
    method: "POST",
    path: requestPath,
    bodyDigest: await digestContextRequestBody(body),
    tenantId: "tenant-a",
    principalId: "principal-a",
    sessionId: "session-a",
    workspaceId: "workspace-a",
    roles: ["member"],
    permissions: ["context:read"],
    ...overrides,
  };
  const assertion = await signContextGatewayAssertion("context-only-secret", claim);
  return new Request(`https://context.internal${requestPath}`, {
    method: options.requestMethod ?? "POST",
    headers: {
      "content-type": "application/json",
      "x-iw-gateway-context": "active-context.v1",
      "x-iw-context-assertion": assertion,
    },
    body,
  });
}

function tamperAssertionAuthority(
  request: Request,
  update: (claim: Record<string, unknown>) => void
): Request {
  const headers = new Headers(request.headers);
  const assertion = headers.get("x-iw-context-assertion")!;
  const [encoded, signature] = assertion.split(".");
  const claim = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Record<
    string,
    unknown
  >;
  update(claim);
  headers.set(
    "x-iw-context-assertion",
    `${Buffer.from(JSON.stringify(claim)).toString("base64url")}.${signature}`
  );
  return new Request(request.url, { method: request.method, headers, body: workerBody });
}

function setupDatabase(): InstanceType<typeof DatabaseSync> {
  const db = new DatabaseSync(":memory:");
  for (const file of [
    "0001_tenant_linked_views.sql",
    "0002_active_context_operational.sql",
    "0004_context_invalidation.sql",
    "0005_context_invalidation_indexes.sql",
  ]) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }
  db.prepare(
    `INSERT INTO tenants (tenant_id, tenant_slug, legal_name, status, region, data_residency, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    "tenant-a",
    "tenant-a",
    "Tenant A",
    "active",
    "auto",
    "auto",
    "2026-08-09T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z"
  );
  db.prepare(
    `INSERT INTO workspaces (workspace_id, tenant_id, workspace_key, name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    "workspace-a",
    "tenant-a",
    "workspace-a",
    "Workspace A",
    "2026-08-09T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z"
  );
  db.prepare(
    `INSERT INTO workspaces (workspace_id, tenant_id, workspace_key, name, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(
    "workspace-b",
    "tenant-a",
    "workspace-b",
    "Workspace B",
    "2026-08-09T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z"
  );
  db.prepare(
    `INSERT INTO tenant_view_registry
       (tenant_id, view_id, view_version, package_id, department_key, view_name, ui_pattern,
        route_template, accepted_anchor_types_json, data_contract_json, projection_query_json,
        fetch_plan_json, field_projection_json, action_projection_json, memory_policy_json,
        evidence_policy_json, freshness_policy_json, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    "tenant-a",
    "accounts",
    1,
    "test-package",
    "support",
    "Accounts",
    "table",
    "/accounts",
    JSON.stringify(["account"]),
    JSON.stringify({ allowedRoles: ["member", "admin"] }),
    JSON.stringify({
      rowPolicy: {
        mode: "workspace_and_principal",
        workspaceField: "workspaceId",
        principalField: "ownerUserId",
        principalRestrictedRoles: ["member"],
      },
    }),
    JSON.stringify({ relations: { depth: 2, types: ["contact"], maximumNodes: 3 } }),
    JSON.stringify({
      allowed: ["entityId", "canonicalType", "displayLabel", "lifecycleState", "attributes.region"],
      sections: [
        "externalIdentities",
        "provenance",
        "evidence",
        "knownRelationships",
        "unresolvedLinks",
        "uncertainties",
      ],
      sensitive: ["attributes.secret"],
    }),
    "{}",
    "{}",
    "{}",
    JSON.stringify({ liveWithinMinutes: 15, recentWithinHours: 24 }),
    "active",
    "2026-08-09T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z"
  );

  const insertEntity = db.prepare(
    `INSERT INTO entity_spine
       (entity_spine_id, tenant_id, canonical_type, canonical_key, display_label,
        lifecycle_state, attributes_json, source_summary_json, created_at, updated_at, deleted_at)
     VALUES (?, ?, 'account', ?, ?, 'active', ?, ?, ?, ?, NULL)`
  );
  insertEntity.run(
    "account-a",
    "tenant-a",
    "account-a",
    "Account A",
    JSON.stringify({
      workspaceId: "workspace-a",
      ownerUserId: "principal-a",
      region: "APAC",
      secret: "red",
    }),
    JSON.stringify({ privateScore: 99 }),
    "2026-08-09T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z"
  );
  insertEntity.run(
    "account-b",
    "tenant-a",
    "account-b",
    "Account B",
    JSON.stringify({
      workspaceId: "workspace-b",
      ownerUserId: "principal-b",
      region: "EMEA",
      secret: "blue",
    }),
    JSON.stringify({ privateScore: 12 }),
    "2026-08-09T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z"
  );
  insertEntity.run(
    "account-shared",
    "tenant-a",
    "account-shared",
    "Account Shared",
    JSON.stringify({
      workspaceId: "workspace-a",
      ownerUserId: "principal-b",
      region: "US",
      secret: "green",
    }),
    "{}",
    "2026-08-09T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z"
  );

  db.prepare(
    `INSERT INTO work_items (
       work_item_id, tenant_id, entity_spine_id, workspace_id, department_key, object_type,
       title, description, status, priority, owner_user_id, due_at,
       custom_fields_json, provenance_json, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '{}', '{}', ?, ?)`
  ).run(
    "work-renewal-1",
    "tenant-a",
    "account-a",
    "workspace-a",
    "support",
    "renewal",
    "Renewal recovery",
    "Recover the at-risk renewal",
    "open",
    "high",
    "principal-a",
    "2026-08-10T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z",
    "2026-08-09T00:00:00.000Z"
  );

  const insertMemory = db.prepare(
    `INSERT INTO memory_entries (
      memory_id, tenant_id, workspace_id, user_id, subject_spine_id, memory_scope,
      memory_kind, memory_key, content_json, summary, source_refs_json, provenance_json,
      confidence, write_authority, status, updated_at, expires_at, created_at, valid_from
    ) VALUES (?, 'tenant-a', ?, ?, ?, ?, 'note', ?, '{}', ?, '[]', '{}', 1, 'system', 'active',
      '2026-08-09T00:00:00.000Z', NULL, '2026-08-09T00:00:00.000Z', '2026-08-09T00:00:00.000Z')`
  );
  insertMemory.run("user-a", null, "principal-a", null, "user", "user-a", "principal-a memory");
  insertMemory.run("user-b", null, "principal-b", null, "user", "user-b", "principal-b memory");
  insertMemory.run("work-a", "workspace-a", null, null, "work", "work-a", "workspace-a memory");
  insertMemory.run("work-b", "workspace-b", null, null, "work", "work-b", "workspace-b memory");
  insertMemory.run("entity-a", null, null, "account-a", "entity", "entity-a", "entity memory");
  insertMemory.run("org-a", null, null, null, "org", "org-a", "organization memory");
  return db;
}

const request: AuthorizedContextFetchRequest = {
  projection: { projectionId: "accounts", viewId: "accounts" },
  selection: { entityId: "account-a", entityType: "account" },
  requestedScopes: ["entity", "memory"],
  relationshipDepth: 0,
  returnState: { route: "/accounts" },
};

function identity(overrides: Partial<TrustedContextIdentity> = {}): TrustedContextIdentity {
  return {
    tenantId: "tenant-a",
    principalId: "principal-a",
    sessionId: "session-a",
    workspaceId: "workspace-a",
    roles: ["member"],
    permissions: ["context:read", "memory:read"],
    ...overrides,
  };
}

function plan(overrides: Partial<ContextPlan> = {}): ContextPlan {
  return {
    tenantId: "tenant-a",
    principalId: "principal-a",
    sessionId: "session-a",
    workspaceId: "workspace-a",
    roles: ["member"],
    permissions: ["context:read", "memory:read"],
    projectionId: "accounts",
    viewId: "accounts",
    selectedEntityId: "account-a",
    selectedEntityType: "account",
    scopes: ["entity", "memory"],
    relationshipDepth: 0,
    assemblyIntent: { purpose: "context_assembly" },
    ...overrides,
  };
}

describe.skipIf(!DatabaseSync)("D1 context authorization boundary", () => {
  let db: InstanceType<typeof DatabaseSync>;
  let env: ContextFetchAdapterEnv;

  beforeEach(() => {
    db = setupDatabase();
    env = { DB: makeD1(db) };
  });

  it("isolates user and work memory for two principals in two workspaces", async () => {
    const portsA = createD1ContextFetchPorts(env);
    await portsA.authorize(identity(), request);
    const snapshotA = await portsA.read(plan());

    const portsB = createD1ContextFetchPorts(env);
    await portsB.authorize(
      identity({ principalId: "principal-b", sessionId: "session-b", workspaceId: "workspace-b" }),
      { ...request, selection: { entityId: "account-b", entityType: "account" } }
    );
    const snapshotB = await portsB.read(
      plan({
        principalId: "principal-b",
        sessionId: "session-b",
        workspaceId: "workspace-b",
        selectedEntityId: "account-b",
      })
    );

    expect(snapshotA.memory.user.map((item) => item.summary)).toEqual(["principal-a memory"]);
    expect(snapshotA.memory.work.map((item) => item.summary)).toEqual(["workspace-a memory"]);
    expect(snapshotB.memory.user.map((item) => item.summary)).toEqual(["principal-b memory"]);
    expect(snapshotB.memory.work.map((item) => item.summary)).toEqual(["workspace-b memory"]);
  });

  it("rejects a role that the selected view does not authorize", async () => {
    const ports = createD1ContextFetchPorts(env);

    await expect(ports.authorize(identity({ roles: ["guest"] }), request)).rejects.toMatchObject({
      code: "PROJECTION_FORBIDDEN",
      status: 403,
    });
  });

  it.each([
    ["missing", {}],
    [
      "malformed",
      {
        rowPolicy: {
          mode: "workspace_and_principal",
          workspaceField: "workspace id",
          principalField: "ownerUserId",
          principalRestrictedRoles: ["member"],
        },
      },
    ],
  ])("denies %s record policy for member and admin views", async (_case, projectionQuery) => {
    db.prepare(
      `UPDATE tenant_view_registry SET projection_query_json = ?
        WHERE tenant_id = 'tenant-a' AND view_id = 'accounts'`
    ).run(JSON.stringify(projectionQuery));

    for (const trusted of [identity(), identity({ principalId: "admin-a", roles: ["admin"] })]) {
      const ports = createD1ContextFetchPorts(env);
      await expect(ports.authorize(trusted, request)).rejects.toMatchObject({
        code: "PROJECTION_POLICY_INVALID",
        status: 403,
      });
    }
  });

  it("hides an entity outside the compiled principal and workspace row policy", async () => {
    const ports = createD1ContextFetchPorts(env);
    await ports.authorize(identity(), request);

    await expect(ports.read(plan({ selectedEntityId: "account-b" }))).rejects.toMatchObject({
      code: "ENTITY_NOT_ACCESSIBLE",
      status: 404,
    });
    await expect(ports.read(plan({ selectedEntityId: "account-shared" }))).rejects.toMatchObject({
      code: "ENTITY_NOT_ACCESSIBLE",
      status: 404,
    });
  });

  it("allows an admin within the workspace but returns only allowlisted fields", async () => {
    const adminIdentity = identity({
      principalId: "admin-a",
      roles: ["admin"],
      permissions: ["context:read", "memory:read"],
    });
    const ports = createD1ContextFetchPorts(env);
    await ports.authorize(adminIdentity, {
      ...request,
      selection: { entityId: "account-shared", entityType: "account" },
    });

    const snapshot = await ports.read(
      plan({ principalId: "admin-a", roles: ["admin"], selectedEntityId: "account-shared" })
    );

    expect(snapshot.selectionFields).toEqual({
      entityId: "account-shared",
      canonicalType: "account",
      displayLabel: "Account Shared",
      lifecycleState: "active",
      attributes: { region: "US" },
    });
  });

  it("omits unallowlisted record sections and fields for member and admin roles", async () => {
    db.prepare(
      `INSERT INTO external_identities
         (external_identity_id, tenant_id, entity_spine_id, provider, object_type,
          external_id, source_priority, active, observed_at)
       VALUES
       ('ext-member', 'tenant-a', 'account-a', 'crm', 'account', 'external-secret-a', 1, 1,
        '2026-08-08T00:00:00.000Z'),
       ('ext-shared', 'tenant-a', 'account-shared', 'crm', 'account', 'external-secret-shared', 1, 1,
        '2026-08-08T00:00:00.000Z')`
    ).run();
    db.prepare(
      `INSERT INTO entity_context_unresolved_links
         (unresolved_link_id, tenant_id, anchor_spine_id, source_ref, reason, status, created_at)
       VALUES
       ('unres-member', 'tenant-a', 'account-a', 'secret:member-link', 'restricted member reason',
        'open', '2026-08-09T00:00:00.000Z'),
       ('unres-shared', 'tenant-a', 'account-shared', 'secret:admin-link', 'restricted admin reason',
        'open', '2026-08-09T00:00:00.000Z')`
    ).run();
    db.prepare(
      `INSERT INTO entity_context_uncertainties
         (uncertainty_id, tenant_id, anchor_spine_id, code, summary, source_refs_json, status, created_at)
       VALUES
       ('unc-member', 'tenant-a', 'account-a', 'restricted_member', 'restricted member uncertainty',
        '["secret:member"]', 'open', '2026-08-09T00:00:00.000Z'),
       ('unc-shared', 'tenant-a', 'account-shared', 'restricted_admin', 'restricted admin uncertainty',
        '["secret:admin"]', 'open', '2026-08-09T00:00:00.000Z')`
    ).run();
    db.prepare(
      `UPDATE tenant_view_registry SET field_projection_json = ?
        WHERE tenant_id = 'tenant-a' AND view_id = 'accounts'`
    ).run(
      JSON.stringify({
        allowed: ["entityId", "displayLabel", "attributes.region"],
        sections: [],
        sensitive: [],
      })
    );

    const memberPorts = createD1ContextFetchPorts(env);
    await memberPorts.authorize(identity(), request);
    const member = await memberPorts.read(plan());

    const adminIdentity = identity({ principalId: "admin-a", roles: ["admin"] });
    const adminPorts = createD1ContextFetchPorts(env);
    await adminPorts.authorize(adminIdentity, {
      ...request,
      selection: { entityId: "account-shared", entityType: "account" },
    });
    const admin = await adminPorts.read(
      plan({ principalId: "admin-a", roles: ["admin"], selectedEntityId: "account-shared" })
    );

    for (const snapshot of [member, admin]) {
      expect(snapshot.selectionFields).not.toHaveProperty("sourceSummary");
      expect(snapshot.selectionFields).not.toHaveProperty("canonicalType");
      expect(snapshot.entityInput.anchor.externalIdentities).toEqual([]);
      expect(snapshot.entityInput.anchor.provenance).toEqual([]);
      expect(snapshot.entityInput.anchor.evidence).toEqual([]);
      expect(snapshot.entityInput.anchor.unresolvedLinks).toEqual([]);
      expect(snapshot.entityInput.anchor.uncertainties).toEqual([]);
      expect(snapshot.entityInput.unresolvedLinks).toEqual([]);
      expect(snapshot.entityInput.uncertainties).toEqual([]);
      expect(snapshot.uncertainties).toEqual([]);
    }

    const bundle = await createContextFetchService(createD1ContextFetchPorts(env)).fetch(
      identity(),
      request
    );
    expect(bundle.entityContext.unresolvedLinks).toEqual([]);
    expect(bundle.entityContext.uncertainties).toEqual([]);
    expect(bundle.formation.unresolvedLinks).toEqual([]);
    expect(bundle.formation.uncertainties).toEqual([]);
    expect(bundle.uncertainty).toEqual({ items: [], unresolvedLinkCount: 0 });
    expect(bundle.principal.workspaceId).toBe("workspace-a");
    expect(bundle.selection.fields.displayLabel).toBe("Account A");
    expect(
      db
        .prepare("SELECT tenant_id, workspace_id, selected_spine_id FROM view_context_snapshots")
        .get()
    ).toEqual({
      tenant_id: "tenant-a",
      workspace_id: "workspace-a",
      selected_spine_id: "account-a",
    });
  });

  it("enforces relationship types and a frontier budget before graph expansion", async () => {
    const insertEntity = db.prepare(
      `INSERT INTO entity_spine
         (entity_spine_id, tenant_id, canonical_type, canonical_key, display_label,
          lifecycle_state, attributes_json, source_summary_json, created_at, updated_at, deleted_at)
       VALUES (?, 'tenant-a', 'person', ?, ?, 'active', ?, '{}',
        '2026-08-09T00:00:00.000Z', '2026-08-09T00:00:00.000Z', NULL)`
    );
    const insertRelationship = db.prepare(
      `INSERT INTO spine_relationships
         (relationship_id, tenant_id, source_spine_id, target_spine_id, relationship_type,
          relationship_data_json, provenance_json, valid_from, created_at, valid_to)
       VALUES (?, 'tenant-a', 'account-a', ?, ?,
        '{"relationshipGroup":"people","relationshipClass":"commercial"}', '{}',
        '2026-08-09T00:00:00.000Z', '2026-08-09T00:00:00.000Z', NULL)`
    );
    for (let index = 1; index <= 8; index += 1) {
      const entityId = `person-${index}`;
      insertEntity.run(
        entityId,
        entityId,
        `Person ${index}`,
        JSON.stringify({ workspaceId: "workspace-a", ownerUserId: "principal-a" })
      );
      insertRelationship.run(`relationship-${index}`, entityId, "contact");
    }
    insertEntity.run(
      "internal-1",
      "internal-1",
      "Internal",
      JSON.stringify({ workspaceId: "workspace-a", ownerUserId: "principal-a" })
    );
    insertRelationship.run("relationship-internal", "internal-1", "internal_only");

    const relationshipRequest: AuthorizedContextFetchRequest = {
      ...request,
      requestedScopes: ["entity", "relationships"],
      relationshipDepth: 2,
    };
    const ports = createD1ContextFetchPorts(env);
    await ports.authorize(identity(), relationshipRequest);
    const snapshot = await ports.read(
      plan({ scopes: ["entity", "relationships"], relationshipDepth: 2 })
    );

    expect(snapshot.entityInput.resolvedRelatedEntities).toHaveLength(3);
    expect(
      snapshot.entityInput.resolvedRelatedEntities.every(
        (entity) => entity.relationship.relationshipType === "contact"
      )
    ).toBe(true);
  });

  it("uses source observation time and summarizes evidence, knowledge, and memory freshness", async () => {
    db.prepare(
      `INSERT INTO source_links
         (source_link_id, tenant_id, entity_spine_id, source_ref, source_layer,
          preview_text, relevance_confidence, source_timestamp_ref, created_at,
          expires_at, is_primary, source_type, link_reason, linked_by, display_label)
       VALUES (
        'evidence-old', 'tenant-a', 'account-a', 'crm:account-a', 'knowledge',
        'Historical account evidence', 0.9, '2025-01-01T00:00:00.000Z',
        '2026-08-09T00:00:00.000Z', NULL, 1, 'test', 'test-evidence', 'test', 'Evidence'
      )`
    ).run();
    db.prepare(
      `INSERT INTO source_links
         (source_link_id, tenant_id, entity_spine_id, source_ref, source_layer,
          preview_text, relevance_confidence, source_timestamp_ref, created_at,
          expires_at, is_primary, source_type, link_reason, linked_by, display_label)
       VALUES (
        'evidence-unknown', 'tenant-a', 'account-a', 'crm:unknown', 'evidence',
        'Unknown observation time', 0.8, NULL, '2026-08-09T00:00:00.000Z', NULL, 0,
        'test', 'test-evidence', 'test', 'Evidence'
      )`
    ).run();
    const scopedRequest: AuthorizedContextFetchRequest = {
      ...request,
      requestedScopes: ["entity", "evidence", "knowledge", "memory"],
    };
    const ports = createD1ContextFetchPorts(env);
    await ports.authorize(identity(), scopedRequest);
    const snapshot = await ports.read(
      plan({ scopes: ["entity", "evidence", "knowledge", "memory"] })
    );

    expect(snapshot.evidence.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          evidenceId: "evidence-old",
          observedAt: "2025-01-01T00:00:00.000Z",
          freshness: "historical",
        }),
      ])
    );
    expect(snapshot.uncertainties).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: "evidence_timestamp_unknown" })])
    );
    expect(snapshot.freshnessSources.map((source) => source.sourceRef)).toEqual(
      expect.arrayContaining([
        "evidence:evidence-old",
        "knowledge:evidence-old",
        "memory:user-a",
        "memory:work-a",
      ])
    );
  });

  it("summarizes every returned external-identity provenance source", async () => {
    const staleDate = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    db.prepare(
      `INSERT INTO external_identities
         (external_identity_id, tenant_id, entity_spine_id, provider, object_type,
          external_id, observed_at, source_priority, active)
       VALUES ('ext-stale', 'tenant-a', 'account-a', 'crm', 'account', 'crm-account-a',
        ?, 1, 1)`
    ).run(staleDate);
    const ports = createD1ContextFetchPorts(env);
    await ports.authorize(identity(), request);

    const snapshot = await ports.read(plan());

    expect(snapshot.entityInput.anchor.provenance).toContainEqual({
      sourceRef: "crm:crm-account-a",
      observedAt: staleDate,
    });
    expect(snapshot.freshnessSources).toContainEqual({
      sourceRef: "crm:crm-account-a",
      observedAt: staleDate,
      status: "stale",
    });
  });

  it("discloses returned external provenance with an invalid observation time as unknown", async () => {
    db.prepare(
      `INSERT INTO external_identities
         (external_identity_id, tenant_id, entity_spine_id, provider, object_type,
          external_id, observed_at, source_priority, active)
       VALUES ('ext-legacy', 'tenant-a', 'account-a', 'legacy-crm', 'account', 'legacy-account-a',
        'not-a-timestamp', 1, 1)`
    ).run();
    const ports = createD1ContextFetchPorts(env);
    await ports.authorize(identity(), request);

    const snapshot = await ports.read(plan());

    expect(snapshot.entityInput.anchor.provenance).toContainEqual({
      sourceRef: "legacy-crm:legacy-account-a",
      observedAt: "not-a-timestamp",
    });
    expect(snapshot.uncertainties).toContainEqual({
      code: "external_identity_timestamp_unknown",
      summary: "External identity legacy-crm:legacy-account-a has no valid observation timestamp",
      sourceRefs: ["legacy-crm:legacy-account-a"],
    });
    expect(snapshot.freshnessSources.map((source) => source.sourceRef)).not.toContain(
      "legacy-crm:legacy-account-a"
    );
  });

  it("ignores expired and structurally invalid last-formed snapshots", async () => {
    const validProjection = {
      entityContext: {
        anchor: {
          canonicalId: "account-a",
          canonicalType: "account",
          lifecycleState: "active",
          externalIdentities: [],
          provenance: [],
          freshness: 1,
          evidence: [],
          knownRelationships: [],
          unresolvedLinks: [],
          uncertainties: [],
        },
        resolvedRelatedEntities: [],
        coverage: 1,
        freshness: 1,
        confidence: 1,
        evidence: [],
        provenance: [],
        knownRelationships: [],
        unresolvedLinks: [],
        uncertainties: [],
      },
      formation: {
        state: "formed",
        anchorEntityId: "account-a",
        resolvedRelatedEntityCount: 0,
        requiredRelationshipGroups: [],
        satisfiedRelationshipGroups: [],
        missingRelationshipGroups: [],
        requiredRelationshipClasses: [],
        satisfiedRelationshipClasses: [],
        missingRelationshipClasses: [],
        unresolvedLinks: [],
        uncertainties: [],
        coverage: 1,
        freshness: 1,
        confidence: 1,
        evidenceCount: 1,
        evaluatedAt: "2026-01-01T00:00:00.000Z",
        policyVersion: "1",
      },
    };
    const insert = db.prepare(
      `INSERT INTO entity360_projection_snapshots VALUES (?, 'tenant-a', 'account-a', ?, ?, ?, ?, ?)`
    );
    insert.run(
      "expired",
      JSON.stringify(validProjection),
      JSON.stringify(validProjection.formation),
      JSON.stringify({ status: "stale", sources: [] }),
      "2026-01-01T00:00:00.000Z",
      "2026-02-01T00:00:00.000Z"
    );
    insert.run(
      "malformed",
      "{}",
      JSON.stringify({ state: "formed" }),
      "{}",
      "2026-08-09T00:00:00.000Z",
      "2099-01-01T00:00:00.000Z"
    );
    const incompleteProjection = structuredClone(validProjection) as Record<string, unknown>;
    delete (incompleteProjection.entityContext as Record<string, unknown>).resolvedRelatedEntities;
    insert.run(
      "discriminator-valid-incomplete",
      JSON.stringify(incompleteProjection),
      JSON.stringify(validProjection.formation),
      JSON.stringify({ status: "stale", sources: [] }),
      "2026-01-01T00:00:00.000Z",
      "2099-01-01T00:00:00.000Z"
    );
    const wrongNestedTypes = structuredClone(validProjection) as Record<string, unknown>;
    const wrongAnchor = (wrongNestedTypes.entityContext as Record<string, unknown>)[
      "anchor"
    ] as Record<string, unknown>;
    wrongAnchor.provenance = [{ sourceRef: 42, observedAt: false }];
    insert.run(
      "discriminator-valid-wrong-nested-types",
      JSON.stringify(wrongNestedTypes),
      JSON.stringify(validProjection.formation),
      JSON.stringify({
        status: "stale",
        sources: [{ sourceRef: 42, observedAt: false, status: "stale" }],
      }),
      "2026-01-01T00:00:00.000Z",
      "2099-01-01T00:00:00.000Z"
    );

    const ports = createD1ContextFetchPorts(env);
    await ports.authorize(identity(), request);
    const snapshot = await ports.read(plan());

    expect(snapshot.entityInput.previouslyFormed).toBe(false);
    await expect(ports.readLastFormedEntity360(plan())).resolves.toBeNull();
  });

  it("rejects a formed snapshot whose freshness omits returned provenance", async () => {
    const projection = structuredClone(formedBundle().entity360!);
    projection.entityContext.anchor.provenance = [
      { sourceRef: "crm:account-a", observedAt: "2026-01-01T00:00:00.000Z" },
    ];
    projection.entityContext.provenance = [...projection.entityContext.anchor.provenance];
    projection.formation.evaluatedAt = "2026-01-01T00:00:00.000Z";
    db.prepare(
      `INSERT INTO entity360_projection_snapshots VALUES
       ('missing-provenance-freshness', 'tenant-a', 'account-a', ?, ?, ?, ?, ?)`
    ).run(
      JSON.stringify(projection),
      JSON.stringify(projection.formation),
      JSON.stringify({ status: "stale", sources: [] }),
      "2026-01-01T00:00:00.000Z",
      "2099-01-01T00:00:00.000Z"
    );
    const ports = createD1ContextFetchPorts(env);
    await ports.authorize(identity(), request);

    await expect(ports.readLastFormedEntity360(plan())).resolves.toBeNull();
  });

  it("rolls back bundle and formed-snapshot persistence when either D1 write fails", async () => {
    const ports = createD1ContextFetchPorts({
      DB: makeD1(db, { failSql: /INSERT INTO entity360_projection_snapshots/ }),
    });

    await expect(ports.persist(formedBundle())).rejects.toThrow("sensitive adapter write failure");

    expect(db.prepare("SELECT COUNT(*) AS count FROM view_context_snapshots").get()).toEqual({
      count: 0,
    });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM entity360_projection_snapshots").get()
    ).toEqual({ count: 0 });
  });

  it("persists the tenant workspace on the spine snapshot without a cache write", async () => {
    const ports = createD1ContextFetchPorts({ DB: makeD1(db) });
    const bundle = {
      ...formedBundle(),
      entity360: null,
      principal: { ...formedBundle().principal, workspaceId: "workspace-a" },
    };

    await expect(ports.persist(bundle)).resolves.toBeUndefined();

    expect(
      db
        .prepare(
          "SELECT tenant_id, workspace_id, principal_id FROM view_context_snapshots WHERE context_id = ?"
        )
        .get("context-atomic")
    ).toEqual({
      tenant_id: "tenant-a",
      workspace_id: "workspace-a",
      principal_id: "principal-a",
    });
  });

  it("returns a generic correlation-bearing 500 without adapter exception text", async () => {
    const correlationId = "correlation-1";
    const failingDb = setupDatabase();
    failingDb.exec("DROP TABLE tenant_view_registry");
    const signed = await signedWorkerRequest();
    const headers = new Headers(signed.headers);
    headers.set("x-correlation-id", correlationId);
    const response = await contextFetchWorker.fetch(
      new Request(signed.url, { method: signed.method, headers, body: workerBody }),
      {
        DB: makeD1(failingDb),
        CONTEXT_FETCH_ASSERTION_SECRET: "context-only-secret",
      } as unknown as ContextFetchAdapterEnv
    );

    expect(response.status).toBe(500);
    expect(response.headers.get("x-correlation-id")).toBe(correlationId);
    expect(await response.json()).toEqual({ error: "CONTEXT_FETCH_FAILED", correlationId });
  });

  it("fails closed with generic 503 when the auth substrate itself is gone", async () => {
    // tenants is the FK parent of the assertion-nonce table: with FK
    // enforcement (as in prod D1), dropping it breaks nonce consumption,
    // which must fail closed without leaking adapter text.
    const failingDb = setupDatabase();
    failingDb.exec("DROP TABLE tenants");
    const signed = await signedWorkerRequest();
    const response = await contextFetchWorker.fetch(
      new Request(signed.url, { method: signed.method, headers: signed.headers, body: workerBody }),
      {
        DB: makeD1(failingDb),
        CONTEXT_FETCH_ASSERTION_SECRET: "context-only-secret",
      } as unknown as ContextFetchAdapterEnv
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "GATEWAY_AUTH_UNAVAILABLE" });
  });

  it("isolates real hot-memory objects across sessions, principals, and workspaces", async () => {
    const memoryNamespace = realMemoryNamespace(db, {
      "tenant-a:session:session-a": { scope: "session", memoryId: "hot-session-a" },
      "tenant-a:session:session-c": { scope: "session", memoryId: "hot-session-c" },
      "tenant-a:session:session-b": { scope: "session", memoryId: "hot-session-b" },
      "tenant-a:user:principal-a": { scope: "user", memoryId: "hot-user-a" },
      "tenant-a:user:principal-b": { scope: "user", memoryId: "hot-user-b" },
      "tenant-a:work:workspace-a": { scope: "work", memoryId: "hot-work-a" },
      "tenant-a:work:workspace-b": { scope: "work", memoryId: "hot-work-b" },
    });

    async function readHot(
      identityOverrides: Partial<TrustedContextIdentity>,
      planOverrides: Partial<ContextPlan>
    ) {
      const ports = createD1ContextFetchPorts({ DB: makeD1(db), MEMORY: memoryNamespace });
      await ports.authorize(identity(identityOverrides), {
        ...request,
        selection: {
          entityId: planOverrides.selectedEntityId ?? "account-a",
          entityType: "account",
        },
      });
      return ports.read(plan(planOverrides));
    }

    const principalA = await readHot({}, {});
    const secondSessionA = await readHot({ sessionId: "session-c" }, { sessionId: "session-c" });
    const principalB = await readHot(
      { principalId: "principal-b", sessionId: "session-b", workspaceId: "workspace-b" },
      {
        principalId: "principal-b",
        sessionId: "session-b",
        workspaceId: "workspace-b",
        selectedEntityId: "account-b",
      }
    );

    expect(principalA.memory.session.map((item) => item.memoryId)).toEqual(["hot-session-a"]);
    expect(secondSessionA.memory.session.map((item) => item.memoryId)).toEqual(["hot-session-c"]);
    expect(principalB.memory.session.map((item) => item.memoryId)).toEqual(["hot-session-b"]);
    expect(principalA.memory.user.map((item) => item.memoryId)).toContain("hot-user-a");
    expect(principalA.memory.user.map((item) => item.memoryId)).not.toContain("hot-user-b");
    expect(principalB.memory.user.map((item) => item.memoryId)).toContain("hot-user-b");
    expect(principalA.memory.work.map((item) => item.memoryId)).toContain("hot-work-a");
    expect(principalA.memory.work.map((item) => item.memoryId)).not.toContain("hot-work-b");
    expect(principalB.memory.work.map((item) => item.memoryId)).toContain("hot-work-b");
  });

  it("makes the production Durable Object own one trusted scope and preserves five keys", async () => {
    const values = new Map<string, unknown>([
      ["session:entries", [hotMemoryEntry("hot-session-a")]],
    ]);
    const storage = {
      async get<T>(key: string): Promise<T | undefined> {
        return values.get(key) as T | undefined;
      },
      async put(key: string, value: unknown) {
        values.set(key, value);
      },
      async transaction<T>(callback: (transaction: DurableObjectTransaction) => Promise<T>) {
        return callback(storage as unknown as DurableObjectTransaction);
      },
    };
    const durable = new ContextMemoryDO({ storage } as unknown as DurableObjectState, {
      DB: makeD1(db),
    });

    const first = await durable.fetch(
      new Request("https://memory.internal/context", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope: "session",
          tenant_id: "tenant-a",
          owner_id: "session-a",
          limit: 12,
        }),
      })
    );
    const wrongOwner = await durable.fetch(
      new Request("https://memory.internal/context", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope: "session",
          tenant_id: "tenant-a",
          owner_id: "session-b",
          limit: 12,
        }),
      })
    );

    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({
      session: [hotMemoryEntry("hot-session-a")],
      user: [],
      work: [],
      entity: [],
      org: [],
    });
    expect(wrongOwner.status).toBe(403);
    expect(await wrongOwner.json()).toEqual({ error: "MEMORY_SCOPE_FORBIDDEN" });
  });

  it.each([
    ["session", "session-a"],
    ["user", "principal-a"],
    ["work", "workspace-a"],
  ] as const)(
    "atomically claims a new %s scope on first write and rejects a second owner",
    async (scope, ownerId) => {
      const values = new Map<string, unknown>();
      const storage = {
        async get<T>(key: string): Promise<T | undefined> {
          const value = values.get(key);
          return value === undefined ? undefined : (structuredClone(value) as T);
        },
        async put(key: string, value: unknown): Promise<void> {
          values.set(key, structuredClone(value));
        },
        async transaction<T>(callback: (transaction: DurableObjectTransaction) => Promise<T>) {
          return callback(storage as unknown as DurableObjectTransaction);
        },
      };
      const durable = new ContextMemoryDO({ storage } as unknown as DurableObjectState, {
        DB: makeD1(db),
      });
      const write = durable.contextPut as unknown as (
        owner: { tenantId: string; scope: HotMemoryScope; ownerId: string },
        entry: Record<string, unknown>
      ) => Promise<void>;
      const owner = { tenantId: "tenant-a", scope, ownerId };
      const entry = hotMemoryEntry(`first-${scope}`);

      await expect(write.call(durable, owner, entry)).resolves.toBeUndefined();
      const read = await durable.fetch(
        new Request("https://memory.internal/context", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            scope,
            tenant_id: owner.tenantId,
            owner_id: owner.ownerId,
            limit: 12,
          }),
        })
      );
      const secondOwner = { ...owner, ownerId: `${owner.ownerId}-other` };

      expect(read.status).toBe(200);
      expect(await read.json()).toEqual({
        session: scope === "session" ? [entry] : [],
        user: scope === "user" ? [entry] : [],
        work: scope === "work" ? [entry] : [],
        entity: [],
        org: [],
      });
      await expect(
        write.call(durable, secondOwner, hotMemoryEntry(`second-${scope}`))
      ).rejects.toThrow("MEMORY_SCOPE_FORBIDDEN");
    }
  );

  it("persists stale groundingState onto a hot memory entry via POST /grounding", async () => {
    const values = new Map<string, unknown>();
    const storage = {
      async get<T>(key: string): Promise<T | undefined> {
        const value = values.get(key);
        return value === undefined ? undefined : (structuredClone(value) as T);
      },
      async put(key: string, value: unknown): Promise<void> {
        values.set(key, structuredClone(value));
      },
      async transaction<T>(callback: (transaction: DurableObjectTransaction) => Promise<T>) {
        return callback(storage as unknown as DurableObjectTransaction);
      },
    };
    const durable = new ContextMemoryDO({ storage } as unknown as DurableObjectState, {
      DB: makeD1(db),
    });
    const write = durable.contextPut as unknown as (
      owner: { tenantId: string; scope: HotMemoryScope; ownerId: string },
      entry: Record<string, unknown>
    ) => Promise<void>;
    const owner = { tenantId: "tenant-a", scope: "user" as const, ownerId: "principal-a" };
    const entry = {
      ...hotMemoryEntry("hot-grounded"),
      content_json: JSON.stringify({
        businessContextRef: {
          goalId: "goal-a",
          formedAgainstAt: "2026-08-01T00:00:00.000Z",
        },
      }),
    };
    await write.call(durable, owner, entry);

    const grounding = await durable.fetch(
      new Request("https://memory.internal/grounding", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          tenant_id: owner.tenantId,
          scope: owner.scope,
          owner_id: owner.ownerId,
          memory_id: "hot-grounded",
          content_record: {
            businessContextRef: {
              goalId: "goal-a",
              formedAgainstAt: "2026-08-01T00:00:00.000Z",
            },
            groundingState: { freshness: "stale", chainComplete: true, stale: true },
          },
        }),
      })
    );
    expect(grounding.status).toBe(200);

    const read = await durable.fetch(
      new Request("https://memory.internal/context", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          scope: owner.scope,
          tenant_id: owner.tenantId,
          owner_id: owner.ownerId,
          limit: 12,
        }),
      })
    );
    const payload = (await read.json()) as Record<string, Array<Record<string, unknown>>>;
    const stored = payload.user[0];
    expect(JSON.parse(String(stored?.content_json))).toMatchObject({
      groundingState: { stale: true, freshness: "stale" },
    });
  });

  it("allows capabilities only after explicit role and permission policy evaluation", async () => {
    db.prepare(
      `UPDATE tenant_view_registry SET action_projection_json = ?
        WHERE tenant_id = 'tenant-a' AND view_id = 'accounts'`
    ).run(
      JSON.stringify({
        read: {
          capabilityId: "account.read",
          enabled: true,
          allowedRoles: ["member", "admin"],
          requiredPermissions: ["account:read"],
          requiresApproval: false,
        },
        update: {
          capabilityId: "account.update",
          enabled: true,
          allowedRoles: ["admin"],
          requiredPermissions: ["account:update"],
          requiresApproval: true,
        },
        legacy: "legacy.capability",
      })
    );
    const authorizedIdentity = identity({
      permissions: ["context:read", "capability:read", "account:read"],
    });
    const capabilityRequest: AuthorizedContextFetchRequest = {
      ...request,
      requestedScopes: ["entity", "capabilities"],
    };
    const ports = createD1ContextFetchPorts(env);
    await ports.authorize(authorizedIdentity, capabilityRequest);
    const snapshot = await ports.read(
      plan({
        permissions: authorizedIdentity.permissions,
        scopes: ["entity", "capabilities"],
      })
    );

    expect(snapshot.capabilities).toEqual([
      {
        capabilityId: "account.read",
        allowed: true,
        reason: "effective_policy_allowed",
        requiresApproval: false,
      },
      {
        capabilityId: "account.update",
        allowed: false,
        reason: "effective_policy_denied",
        requiresApproval: true,
      },
      {
        capabilityId: "legacy.capability",
        allowed: false,
        reason: "policy_not_evaluated",
        requiresApproval: true,
      },
    ]);
  });

  it("accepts one exact signed request and rejects its replay", async () => {
    const request = await signedWorkerRequest();
    const replay = request.clone();
    const workerEnv = {
      DB: makeD1(db),
      CONTEXT_FETCH_ASSERTION_SECRET: "context-only-secret",
    } as unknown as ContextFetchAdapterEnv;

    const first = await contextFetchWorker.fetch(request, workerEnv);
    const second = await contextFetchWorker.fetch(replay, workerEnv);

    expect(first.status).toBe(200);
    expect(second.status).toBe(401);
    expect(await second.json()).toEqual({ error: "GATEWAY_ASSERTION_REPLAYED" });
  });

  it("rejects signed claims that are expired or too far in the future", async () => {
    const now = Math.floor(Date.now() / 1000);
    const workerEnv = {
      DB: makeD1(db),
      CONTEXT_FETCH_ASSERTION_SECRET: "context-only-secret",
    } as unknown as ContextFetchAdapterEnv;

    const expired = await contextFetchWorker.fetch(
      await signedWorkerRequest({ issuedAt: now - 60, expiresAt: now - 30 }),
      workerEnv
    );
    const future = await contextFetchWorker.fetch(
      await signedWorkerRequest({ issuedAt: now + 60, expiresAt: now + 90 }),
      workerEnv
    );

    expect(expired.status).toBe(401);
    expect(future.status).toBe(401);
  });

  it("rejects tampering with method, path, body, tenant, principal, or permissions", async () => {
    const workerEnv = {
      DB: makeD1(db),
      CONTEXT_FETCH_ASSERTION_SECRET: "context-only-secret",
    } as unknown as ContextFetchAdapterEnv;
    const methodClaim = await signedWorkerRequest({ method: "GET" });
    const pathClaim = await signedWorkerRequest({ path: "/v1/tenants/tenant-b/context:fetch" });
    const bodyClaim = await signedWorkerRequest();
    const tamperedBody = new Request(bodyClaim.url, {
      method: "POST",
      headers: bodyClaim.headers,
      body: workerBody.replace("account-a", "account-b"),
    });
    const tenantClaim = await signedWorkerRequest({ tenantId: "tenant-b" });
    const principalClaim = tamperAssertionAuthority(await signedWorkerRequest(), (claim) => {
      claim.principalId = "principal-attacker";
    });
    const permissionsClaim = tamperAssertionAuthority(await signedWorkerRequest(), (claim) => {
      claim.permissions = ["context:read", "memory:read"];
    });

    for (const request of [
      methodClaim,
      pathClaim,
      tamperedBody,
      tenantClaim,
      principalClaim,
      permissionsClaim,
    ]) {
      const response = await contextFetchWorker.fetch(request, workerEnv);
      expect(response.status).toBe(401);
    }
  });
});

function mockSpine(body: unknown, status = 200): NonNullable<ContextFetchAdapterEnv["SPINE"]> {
  return {
    fetch: async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "content-type": "application/json" },
      }),
  } as unknown as NonNullable<ContextFetchAdapterEnv["SPINE"]>;
}

describe.skipIf(!DatabaseSync)("Canonical Spine truth anchor (Neon via SPINE binding)", () => {
  let db: InstanceType<typeof DatabaseSync>;

  beforeEach(() => {
    db = setupDatabase();
  });

  it("presents the tenant-checked Neon record on the bundle", async () => {
    const spineRecord = { canonical_id: "account-a", name: "Account A", health_score: 82 };
    const env: ContextFetchAdapterEnv = {
      DB: makeD1(db),
      SPINE: mockSpine({ tenant_id: "tenant-a", data: spineRecord }),
    };
    const bundle = await createContextFetchService(createD1ContextFetchPorts(env)).fetch(
      identity(),
      request
    );
    expect(bundle.canonicalSpine).toMatchObject({
      plane: "neon",
      role: "canonical_fact",
      tenantId: "tenant-a",
      entityId: "account-a",
      record: spineRecord,
    });
    expect(bundle.freshness.sources.map((source) => source.sourceRef)).toContain(
      "neon:v_entity360:account-a"
    );
  });

  it("rejects a Spine response for the wrong tenant", async () => {
    const env: ContextFetchAdapterEnv = {
      DB: makeD1(db),
      SPINE: mockSpine({ tenant_id: "tenant-evil", data: { canonical_id: "account-a" } }),
    };
    const bundle = await createContextFetchService(createD1ContextFetchPorts(env)).fetch(
      identity(),
      request
    );
    expect(bundle.canonicalSpine).toBeUndefined();
    expect(bundle.uncertainty.items).toContainEqual(
      expect.objectContaining({ code: "canonical_spine_tenant_mismatch" })
    );
  });

  it("marks canonical unavailable when Spine fails instead of pretending D1 is canonical", async () => {
    const env: ContextFetchAdapterEnv = {
      DB: makeD1(db),
      SPINE: mockSpine({ error: "entity360_not_found" }, 404),
    };
    const bundle = await createContextFetchService(createD1ContextFetchPorts(env)).fetch(
      identity(),
      request
    );
    expect(bundle.canonicalSpine).toBeUndefined();
    expect(bundle.uncertainty.items).toContainEqual(
      expect.objectContaining({ code: "canonical_spine_unavailable" })
    );
    expect(bundle.selection.entityId).toBe("account-a");
  });

  it("omits the anchor when SPINE is unbound", async () => {
    const bundle = await createContextFetchService(
      createD1ContextFetchPorts({ DB: makeD1(db) })
    ).fetch(identity(), request);
    expect(bundle.canonicalSpine).toBeUndefined();
    expect(
      bundle.uncertainty.items.filter((item) => item.code.startsWith("canonical_spine_"))
    ).toEqual([]);
  });
});

describe.skipIf(!DatabaseSync)("Work-root assembly and config receipt", () => {
  let db: InstanceType<typeof DatabaseSync>;

  beforeEach(() => {
    db = setupDatabase();
  });

  it("loads the tenant-scoped Work row as the graph root", async () => {
    const bundle = await createContextFetchService(
      createD1ContextFetchPorts({ DB: makeD1(db) })
    ).fetch(identity(), { ...request, purpose: "workbench_view", workId: "work-renewal-1" });

    expect(bundle.workRoot).toMatchObject({
      workId: "work-renewal-1",
      title: "Renewal recovery",
      status: "open",
      priority: "high",
      linkedEntityId: "account-a",
      source: "spine_work_item",
    });
    expect(bundle.workRoot?.neighborhood.entityIds).toContain("account-a");
    expect(bundle.receipt.configSha).toBeNull();
    expect(bundle.receipt.configAuthority).toBe("unknown");
    expect(bundle.freshness.sources.map((source) => source.sourceRef)).toContain(
      "work:work-renewal-1"
    );
    expect(bundle.ranking?.workId).toBe("work-renewal-1");
    expect(bundle.ranking?.rank).toBe(bundle.workRoot?.priorityRank);
    expect(bundle.workRoot?.priority).toBe("high");
    expect(bundle.ranking?.rank).not.toBe(bundle.workRoot?.priority);
    expect(bundle.ranking?.contributions.some((item) => item.key === "work_priority_label")).toBe(
      true
    );
  });

  it("does not invent a Work row and records the gap", async () => {
    const bundle = await createContextFetchService(
      createD1ContextFetchPorts({ DB: makeD1(db) })
    ).fetch(identity(), { ...request, workId: "work-does-not-exist" });
    expect(bundle.workRoot).toBeNull();
    expect(bundle.uncertainty.items).toContainEqual(
      expect.objectContaining({ code: "work_root_unresolved" })
    );
  });

  it("does not use another workspace's Work as the graph root", async () => {
    const bundle = await createContextFetchService(
      createD1ContextFetchPorts({ DB: makeD1(db) })
    ).fetch(
      identity({
        principalId: "principal-b",
        sessionId: "session-b",
        workspaceId: "workspace-b",
      }),
      {
        ...request,
        selection: { entityId: "account-b", entityType: "account" },
        workId: "work-renewal-1",
      }
    );
    expect(bundle.workRoot).toBeNull();
    expect(bundle.uncertainty.items).toContainEqual(
      expect.objectContaining({ code: "work_root_unresolved" })
    );
    expect(bundle.selection.entityId).toBe("account-b");
    expect(bundle.ranking?.missing).toContain("work_root");
    expect(bundle.ranking?.workId).toBeUndefined();
    expect(bundle.ranking?.contributions.some((item) => item.key === "work_priority_label")).toBe(
      false
    );
  });

  it("keeps Work as the root when the selected entity is a neighborhood member", async () => {
    const bundle = await createContextFetchService(
      createD1ContextFetchPorts({ DB: makeD1(db) })
    ).fetch(
      identity({
        principalId: "admin-a",
        roles: ["admin"],
      }),
      {
        ...request,
        selection: { entityId: "account-shared", entityType: "account" },
        workId: "work-renewal-1",
      }
    );
    expect(bundle.workRoot).toMatchObject({
      workId: "work-renewal-1",
      linkedEntityId: "account-a",
      priority: "high",
    });
    expect(bundle.workRoot?.dueAt).toBe("2026-08-10T00:00:00.000Z");
    expect(bundle.selection.entityId).toBe("account-shared");
    expect(bundle.uncertainty.items).toContainEqual(
      expect.objectContaining({ code: "work_root_anchor_mismatch" })
    );
  });

  it("stamps Gateway hop SHA on the receipt and rejects a non-hex pin", async () => {
    const sha = "c".repeat(64);
    const pinned = await createContextFetchService(
      createD1ContextFetchPorts({
        DB: makeD1(db),
        EFFECTIVE_CONFIG_SHA: sha,
        EFFECTIVE_CONFIG_AUTHORITY: "compiled",
      })
    ).fetch(identity(), request);
    expect(pinned.receipt.configSha).toBe(sha);
    expect(pinned.receipt.configAuthority).toBe("compiled");

    const garbage = await createContextFetchService(
      createD1ContextFetchPorts({
        DB: makeD1(db),
        EFFECTIVE_CONFIG_SHA: "not-a-sha",
        EFFECTIVE_CONFIG_AUTHORITY: "compiled",
      })
    ).fetch(identity(), request);
    expect(garbage.receipt.configSha).toBeNull();
    expect(garbage.receipt.configAuthority).toBe("unknown");
  });

  it("ranks tenant-scoped neighborhood signals deterministically with the Work root", async () => {
    db.prepare(
      `INSERT INTO entity_spine
         (entity_spine_id, tenant_id, canonical_type, canonical_key, display_label,
          lifecycle_state, attributes_json, source_summary_json, created_at, updated_at, deleted_at)
       VALUES (?, 'tenant-a', 'signal', ?, 'Renewal risk', 'active', '{}', '{}', ?, ?, NULL)`
    ).run(
      "signal-renewal-1",
      "signal-renewal-1",
      "2026-08-09T00:00:00.000Z",
      "2026-08-09T00:00:00.000Z"
    );
    db.prepare(
      `INSERT INTO signals (
         signal_id, tenant_id, entity_spine_id, subject_spine_id, signal_type, category,
         title, severity, status, dimensions_json, origin_json, detected_at
       ) VALUES (?, 'tenant-a', ?, 'account-a', 'renewal_risk', 'risk', 'Renewal at risk',
         'high', 'open', '{}', ?, '2026-08-09T00:00:00.000Z')`
    ).run("sig-renewal-1", "signal-renewal-1", JSON.stringify({ generated_by: "pipeline" }));

    const sha = "d".repeat(64);
    const ports = createD1ContextFetchPorts({
      DB: makeD1(db),
      EFFECTIVE_CONFIG_SHA: sha,
      EFFECTIVE_CONFIG_AUTHORITY: "compiled",
    });
    const service = createContextFetchService({
      ...ports,
      now: () => new Date("2026-08-09T10:00:00.000Z"),
    });
    const first = await service.fetch(identity(), {
      ...request,
      workId: "work-renewal-1",
    });
    const second = await service.fetch(identity(), {
      ...request,
      workId: "work-renewal-1",
    });

    expect(first.ranking?.configSha).toBe(sha);
    expect(JSON.stringify(first.ranking)).toBe(JSON.stringify(second.ranking));
    expect(first.ranking?.contributions.some((item) => item.key === "signal_severity")).toBe(true);
    expect(first.ranking?.contributions.some((item) => item.key === "due_date_urgency")).toBe(true);
  });

  it("does not promote missing or fabricated signal origins to pipeline authority", async () => {
    for (const [spineId, signalId, originJson] of [
      ["signal-missing-1", "sig-missing-1", "{}"],
      ["signal-fake-1", "sig-fake-1", JSON.stringify({ generated_by: "admin" })],
      ["signal-pipe-2", "sig-pipe-2", JSON.stringify({ generated_by: "pipeline" })],
    ] as const) {
      db.prepare(
        `INSERT INTO entity_spine
           (entity_spine_id, tenant_id, canonical_type, canonical_key, display_label,
            lifecycle_state, attributes_json, source_summary_json, created_at, updated_at, deleted_at)
         VALUES (?, 'tenant-a', 'signal', ?, ?, 'active', '{}', '{}', ?, ?, NULL)`
      ).run(spineId, spineId, signalId, "2026-08-09T00:00:00.000Z", "2026-08-09T00:00:00.000Z");
      db.prepare(
        `INSERT INTO signals (
           signal_id, tenant_id, entity_spine_id, subject_spine_id, signal_type, category,
           title, severity, status, dimensions_json, origin_json, detected_at
         ) VALUES (?, 'tenant-a', ?, 'account-a', 'renewal_risk', 'risk', ?,
           'critical', 'open', '{}', ?, '2026-08-09T00:00:00.000Z')`
      ).run(signalId, spineId, signalId, originJson);
    }

    const bundle = await createContextFetchService(
      createD1ContextFetchPorts({ DB: makeD1(db) })
    ).fetch(identity(), { ...request, workId: "work-renewal-1" });

    expect(bundle.ranking?.missing).toContain("signal_origin_uncertain");
    const severity = bundle.ranking?.contributions.find((item) => item.key === "signal_severity");
    expect(severity?.evidenceRefs).toContain("signal:sig-pipe-2");
    expect(severity?.evidenceRefs).not.toContain("signal:sig-missing-1");
    expect(severity?.evidenceRefs).not.toContain("signal:sig-fake-1");
    expect(bundle.ranking?.conflicts.some((item) => item.code === "uncertain_signal_origin")).toBe(
      true
    );
  });

  it("invalidates derived snapshots on source change without deleting Work", async () => {
    const d1 = makeD1(db);
    const ports = createD1ContextFetchPorts({ DB: d1 });
    const bundle = {
      ...formedBundle(),
      assemblyIntent: { purpose: "context_assembly", workId: "work-renewal-1" },
      principal: { ...formedBundle().principal, workspaceId: "workspace-a" },
    };
    await ports.persist(bundle);
    const workBefore = db
      .prepare("SELECT COUNT(*) AS count FROM work_items WHERE tenant_id = 'tenant-a'")
      .get() as { count: number };

    const result = await applyContextInvalidation(d1, {
      tenantId: "tenant-a",
      cause: "source",
      workspaceId: "workspace-a",
      entityId: "account-a",
    });

    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.deletedSnapshotIds).toContain("context-atomic");
    expect(result.deletedEntity360Anchors).toContain("account-a");
    expect(db.prepare("SELECT COUNT(*) AS count FROM view_context_snapshots").get()).toEqual({
      count: 0,
    });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM entity360_projection_snapshots").get()
    ).toEqual({ count: 0 });
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM work_items WHERE tenant_id = 'tenant-a'").get()
    ).toEqual(workBefore);
    await expect(ports.readLastFormedEntity360(plan())).resolves.toBeNull();
  });

  it("CTX-02: source invalidation fans out to relationship neighbors' snapshots", async () => {
    const d1 = makeD1(db);
    const ports = createD1ContextFetchPorts({ DB: d1 });
    // account-neighbor is declared related to account-a; its derived snapshot
    // embeds account-a and must be invalidated when account-a changes.
    db.prepare(
      `INSERT INTO entity_spine
         (entity_spine_id, tenant_id, canonical_type, canonical_key, display_label,
          lifecycle_state, attributes_json, source_summary_json, created_at, updated_at, deleted_at)
       VALUES ('account-neighbor', 'tenant-a', 'account', 'account-neighbor', 'Neighbor',
         'active', '{}', '{}', '2026-08-09T00:00:00.000Z', '2026-08-09T00:00:00.000Z', NULL)`
    ).run();
    db.prepare(
      `INSERT INTO spine_relationships
         (relationship_id, tenant_id, source_spine_id, target_spine_id, relationship_type,
          relationship_data_json, provenance_json, valid_from, created_at, valid_to)
       VALUES ('rel-neighbor', 'tenant-a', 'account-neighbor', 'account-a', 'related_to',
         '{}', '{}', '2026-08-09T00:00:00.000Z', '2026-08-09T00:00:00.000Z', NULL)`
    ).run();
    await ports.persist({
      ...formedBundle(),
      contextId: "ctx-neighbor",
      selection: { entityId: "account-neighbor", entityType: "account", fields: {} },
      entity360: null,
    });

    const result = await applyContextInvalidation(d1, {
      tenantId: "tenant-a",
      cause: "source",
      entityId: "account-a",
    });

    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.deletedSnapshotIds).toContain("ctx-neighbor");
  });

  it("CTX-03: an invalidation during assembly prevents persisting a stale snapshot", async () => {
    const d1 = makeD1(db);
    const ports = createD1ContextFetchPorts({ DB: d1 });
    const bundle = {
      ...formedBundle(),
      contextId: "ctx-stale",
      assemblyIntent: { purpose: "context_assembly", workId: "work-renewal-1" },
    };
    // Assembly read sources at 2026-08-09T00:00:00Z; the invalidation landed after.
    db.prepare(
      `INSERT INTO context_invalidation_events (
         event_id, tenant_id, workspace_id, cause, work_id, entity_id, principal_id,
         config_sha, keys_json, deleted_snapshot_ids_json, deleted_entity360_anchors_json, created_at
       ) VALUES (
         'evt-during-assembly', 'tenant-a', NULL, 'source', NULL, 'account-a', NULL,
         NULL, '[]', '[]', '[]', '2026-08-09T01:00:00.000Z'
       )`
    ).run();

    await ports.persist(bundle);

    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM view_context_snapshots WHERE context_id = 'ctx-stale'"
        )
        .get()
    ).toEqual({ count: 0 });
  });

  it("CTX-03: a bundle assembled after the invalidation still persists", async () => {
    const d1 = makeD1(db);
    const ports = createD1ContextFetchPorts({ DB: d1 });
    const bundle = {
      ...formedBundle(),
      contextId: "ctx-fresh",
      assemblyIntent: { purpose: "context_assembly", workId: "work-renewal-1" },
      receipt: {
        ...formedBundle().receipt,
        assembledAt: "2026-08-10T00:00:00.000Z",
      },
    };
    db.prepare(
      `INSERT INTO context_invalidation_events (
         event_id, tenant_id, workspace_id, cause, work_id, entity_id, principal_id,
         config_sha, keys_json, deleted_snapshot_ids_json, deleted_entity360_anchors_json, created_at
       ) VALUES (
         'evt-before-assembly', 'tenant-a', NULL, 'source', NULL, 'account-a', NULL,
         NULL, '[]', '[]', '[]', '2026-08-09T01:00:00.000Z'
       )`
    ).run();

    await ports.persist(bundle);

    expect(
      db
        .prepare(
          "SELECT COUNT(*) AS count FROM view_context_snapshots WHERE context_id = 'ctx-fresh'"
        )
        .get()
    ).toEqual({ count: 1 });
  });

  it("keeps another workspace and another tenant's derived cache", async () => {
    const d1 = makeD1(db);
    const ports = createD1ContextFetchPorts({ DB: d1 });
    await ports.persist({
      ...formedBundle(),
      contextId: "ctx-a",
      principal: { ...formedBundle().principal, workspaceId: "workspace-a" },
      assemblyIntent: { purpose: "context_assembly", workId: "work-renewal-1" },
    });
    await ports.persist({
      ...formedBundle(),
      contextId: "ctx-b",
      selection: { ...formedBundle().selection, entityId: "account-b" },
      principal: {
        ...formedBundle().principal,
        principalId: "principal-b",
        workspaceId: "workspace-b",
      },
      assemblyIntent: { purpose: "context_assembly", workId: "work-other" },
      entity360: null,
    });
    db.prepare(
      `INSERT INTO tenants (tenant_id, tenant_slug, legal_name, status, region, data_residency, created_at, updated_at)
       VALUES ('tenant-b', 'tenant-b', 'Tenant B', 'active', 'auto', 'auto',
               '2026-08-09T00:00:00.000Z', '2026-08-09T00:00:00.000Z')`
    ).run();
    db.prepare(
      `INSERT INTO view_context_snapshots (
         context_id, tenant_id, workspace_id, principal_id, source_view_id, target_view_id,
         selected_spine_id, context_bundle_json, policy_snapshot_json, freshness_summary_json,
         return_state_json, created_at, expires_at
       ) VALUES (
         'ctx-foreign', 'tenant-b', NULL, 'principal-x', 'accounts', NULL, NULL,
         '{}', '{}', '{}', '{}', '2026-08-09T00:00:00.000Z', '2099-01-01T00:00:00.000Z'
       )`
    ).run();

    await applyContextInvalidation(d1, {
      tenantId: "tenant-a",
      cause: "work",
      workspaceId: "workspace-a",
      workId: "work-renewal-1",
    });

    const remaining = db
      .prepare("SELECT context_id FROM view_context_snapshots ORDER BY context_id")
      .all() as Array<{ context_id: string }>;
    expect(remaining.map((row) => row.context_id)).toEqual(["ctx-b", "ctx-foreign"]);
  });

  it("invalidates only the selected entity snapshot inside the same workspace", async () => {
    const d1 = makeD1(db);
    const ports = createD1ContextFetchPorts({ DB: d1 });
    await ports.persist({
      ...formedBundle(),
      contextId: "ctx-entity-a",
      principal: { ...formedBundle().principal, workspaceId: "workspace-a" },
      assemblyIntent: { purpose: "context_assembly", workId: "work-renewal-1" },
    });
    await ports.persist({
      ...formedBundle(),
      contextId: "ctx-entity-b",
      selection: { ...formedBundle().selection, entityId: "account-b" },
      principal: { ...formedBundle().principal, workspaceId: "workspace-a" },
      assemblyIntent: { purpose: "context_assembly", workId: "work-other" },
      entity360: null,
    });

    const result = await applyContextInvalidation(d1, {
      tenantId: "tenant-a",
      cause: "source",
      workspaceId: "workspace-a",
      entityId: "account-a",
    });
    expect("error" in result).toBe(false);
    if ("error" in result) return;
    expect(result.deletedSnapshotIds).toEqual(["ctx-entity-a"]);
    const remaining = db
      .prepare("SELECT context_id FROM view_context_snapshots ORDER BY context_id")
      .all() as Array<{ context_id: string }>;
    expect(remaining.map((row) => row.context_id)).toEqual(["ctx-entity-b"]);
  });

  it("rejects a cross-tenant invalidate hop and accepts a signed tenant-scoped hop", async () => {
    const ports = createD1ContextFetchPorts({ DB: makeD1(db) });
    await ports.persist({
      ...formedBundle(),
      principal: { ...formedBundle().principal, workspaceId: "workspace-a" },
    });
    const workerEnv = {
      DB: makeD1(db),
      CONTEXT_FETCH_ASSERTION_SECRET: "context-only-secret",
    } as unknown as ContextFetchAdapterEnv;

    const mismatchBody = JSON.stringify({
      tenantId: "tenant-b",
      cause: "source",
      entityId: "account-a",
    });
    const mismatch = await contextFetchWorker.fetch(
      await signedWorkerRequest(
        { path: "/v1/tenants/tenant-a/context:invalidate" },
        { body: mismatchBody, requestPath: "/v1/tenants/tenant-a/context:invalidate" }
      ),
      workerEnv
    );
    expect(mismatch.status).toBe(403);

    const okBody = JSON.stringify({
      tenantId: "tenant-a",
      cause: "permission",
      principalId: "principal-a",
    });
    const ok = await contextFetchWorker.fetch(
      await signedWorkerRequest(
        { path: "/v1/tenants/tenant-a/context:invalidate" },
        { body: okBody, requestPath: "/v1/tenants/tenant-a/context:invalidate" }
      ),
      workerEnv
    );
    expect(ok.status).toBe(200);
    const payload = (await ok.json()) as { deletedSnapshotIds: string[] };
    expect(payload.deletedSnapshotIds).toContain("context-atomic");
  });

  it("lists only this tenant's assembly traces and records auth failures", async () => {
    const workerEnv = {
      DB: makeD1(db),
      CONTEXT_FETCH_ASSERTION_SECRET: "context-only-secret",
    } as unknown as ContextFetchAdapterEnv;
    db.prepare(
      `INSERT INTO tenants (tenant_id, tenant_slug, legal_name, status, region, data_residency, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      "tenant-b",
      "tenant-b",
      "Tenant B",
      "active",
      "auto",
      "auto",
      "2026-08-09T00:00:00.000Z",
      "2026-08-09T00:00:00.000Z"
    );
    const d1 = makeD1(db);
    await recordContextAssemblyTrace(d1, {
      fetchRunId: "run-a",
      tenantId: "tenant-a",
      principalId: "principal-a",
      status: "assembled",
      latencyMs: 12,
      exclusions: ["work_root_unresolved"],
      configSha: null,
      configAuthority: "unknown",
      startedAt: "2026-10-09T00:00:00.000Z",
      completedAt: "2026-10-09T00:00:00.012Z",
    });
    await recordContextAssemblyTrace(d1, {
      fetchRunId: "run-b",
      tenantId: "tenant-b",
      principalId: "principal-b",
      status: "assembled",
      latencyMs: 9,
      exclusions: [],
      configSha: null,
      configAuthority: "unknown",
      startedAt: "2026-10-09T00:00:00.000Z",
      completedAt: "2026-10-09T00:00:00.009Z",
    });

    const unsigned = await contextFetchWorker.fetch(
      new Request("https://context.internal/v1/tenants/tenant-a/context:fetch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: workerBody,
      }),
      workerEnv
    );
    expect(unsigned.status).toBe(401);

    const memberTraces = await contextFetchWorker.fetch(
      await signedWorkerRequest(
        { path: "/v1/tenants/tenant-a/context:traces" },
        { body: "{}", requestPath: "/v1/tenants/tenant-a/context:traces" }
      ),
      workerEnv
    );
    expect(memberTraces.status).toBe(403);

    const traces = await contextFetchWorker.fetch(
      await signedWorkerRequest(
        { path: "/v1/tenants/tenant-a/context:traces", permissions: ["platform:read"] },
        { body: "{}", requestPath: "/v1/tenants/tenant-a/context:traces" }
      ),
      workerEnv
    );
    expect(traces.status).toBe(200);
    const dashboard = (await traces.json()) as {
      tenantId: string;
      traces: Array<{ fetchRunId: string; tenantId: string; status: string; authFailure?: string }>;
    };
    expect(dashboard.tenantId).toBe("tenant-a");
    expect(dashboard.traces.every((row) => row.tenantId === "tenant-a")).toBe(true);
    expect(dashboard.traces.some((row) => row.fetchRunId === "run-b")).toBe(false);
    expect(dashboard.traces.some((row) => row.status === "auth_failure")).toBe(false);
    expect(dashboard.traces.some((row) => row.fetchRunId === "run-a")).toBe(true);

    const mismatchBody = JSON.stringify({ tenantId: "tenant-b" });
    const mismatch = await contextFetchWorker.fetch(
      await signedWorkerRequest(
        {
          path: "/v1/tenants/tenant-a/context:traces",
          permissions: ["platform:read"],
        },
        { body: mismatchBody, requestPath: "/v1/tenants/tenant-a/context:traces" }
      ),
      workerEnv
    );
    expect(mismatch.status).toBe(403);
  });
});
