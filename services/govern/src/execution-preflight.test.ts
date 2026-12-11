import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it, vi } from "vitest";
import {
  CapabilityFabric,
  StaticConnectionLookup,
  StaticPolicySource,
  createCanonicalRegistry,
  policySnapshot,
  capabilityPermissionsForRole,
  normalizeGovernanceRole,
  isHealthy,
  type D1Like,
} from "@spineworkspace/capability";
import { assertFreshExecutionAuthority } from "./execution-preflight";

async function fixture(options: { actorRole?: string; requiredPermissions?: string[] } = {}) {
  const raw = new DatabaseSync(":memory:");
  raw.exec(`CREATE TABLE tenants(id TEXT PRIMARY KEY, status TEXT);
    INSERT INTO tenants VALUES ('tenant','active');
    CREATE TABLE tenant_users(id TEXT, principal_id TEXT, tenant_id TEXT, status TEXT, role TEXT);
    CREATE TABLE workspaces(id TEXT, tenant_id TEXT, created_at TEXT);
    CREATE TABLE governance_policy_snapshots(tenant_id TEXT, snapshot_json TEXT, created_at TEXT, id TEXT DEFAULT 'fixture');
    CREATE TABLE tenant_connections(tenant_id TEXT,workspace_id TEXT,id TEXT,authorization_status TEXT);
    INSERT INTO tenant_connections VALUES ('tenant','workspace','connection','active');
    CREATE TABLE tenant_integrations(tenant_id TEXT,provider_config_key TEXT,nango_connection_id TEXT,status TEXT,metadata TEXT,updated_at TEXT);
    INSERT INTO tenant_users VALUES ('membership-a','actor','tenant','active','member'),('membership-b','approver','tenant','active','Manager');
    INSERT INTO workspaces VALUES ('workspace','tenant','2026-01-01');`);
  raw.exec("ALTER TABLE tenant_users ADD COLUMN metadata TEXT");
  const db: D1Like = {
    prepare(sql) {
      let values: SQLInputValue[] = [];
      const stmt = {
        bind(...args: unknown[]) {
          values = args as SQLInputValue[];
          return stmt;
        },
        async first<T>() {
          return (raw.prepare(sql).get(...values) ?? null) as T | null;
        },
        async all<T>() {
          return { results: raw.prepare(sql).all(...values) as T[] };
        },
        async run() {
          const r = raw.prepare(sql).run(...values);
          return { success: true, meta: { changes: Number(r.changes) } };
        },
      };
      return stmt;
    },
  };
  const connection = {
    id: "connection",
    tenantId: "tenant",
    workspaceId: "workspace",
    connectorId: "google",
    connectionType: "google_workspace",
    provider: "gmail",
    grantedScopes: ["https://www.googleapis.com/auth/gmail.send"],
    status: "healthy" as const,
  };
  const actorRole = options.actorRole ?? "Member";
  raw.prepare("UPDATE tenant_users SET role = ? WHERE principal_id = 'actor'").run(actorRole);
  const policy = policySnapshot("tenant", { requiredPermissions: options.requiredPermissions ?? [] });
  if (options.requiredPermissions) raw.prepare("INSERT INTO governance_policy_snapshots(tenant_id,snapshot_json,created_at) VALUES (?,?,?)")
    .run("tenant", JSON.stringify(policy), "2026-10-27");
  const fabric = new CapabilityFabric(
    createCanonicalRegistry(),
    new StaticConnectionLookup([connection]),
    new StaticPolicySource(policy)
  );
  const prepared = await fabric.prepareAction({
    actor: {
      actorId: "actor",
      actorType: "human",
      tenantId: "tenant",
      workspaceId: "workspace",
      roles: [normalizeGovernanceRole(actorRole)],
      permissions: capabilityPermissionsForRole(actorRole),
    },
    intent: {
      capabilityId: "email.send",
      input: { to: ["test@example.test"], subject: "Fixture", body: "Fixture" },
    },
    context: { origin: "workbench", correlationId: "fixture" },
    expectedEffects: [{ description: "Send fixture", assertions: { status: "SENT" } }],
  });
  if (!isHealthy(prepared)) throw new Error("fixture preparation failed");
  return {
    raw,
    db,
    fabric,
    connection,
    policy,
    plan: prepared.data.plan,
    decision: prepared.data.decision,
  };
}

describe("fresh execution authority over actual membership rows", () => {
  it("preserves an unchanged Owner's canonical grants under a policy requiring governance read", async () => {
    const f = await fixture({ actorRole: "Owner", requiredPermissions: ["platform:governance:read"] });
    try {
      expect(f.decision.decision).toBe("approval_required");
      await expect(assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })).resolves.toBeUndefined();
    } finally { f.raw.close(); }
  });

  it.each(["demoted", "revoked"])("does not preserve saved Owner grants after current membership is %s", async (change) => {
    const f = await fixture({ actorRole: "Owner", requiredPermissions: ["platform:governance:read"] });
    try {
      await assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" });
      if (change === "demoted") f.raw.exec("UPDATE tenant_users SET role='Member' WHERE principal_id='actor'");
      else f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor'");
      await expect(assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })).rejects.toThrow(
        change === "demoted" ? "execution_policy_changed" : "active_membership_required"
      );
    } finally { f.raw.close(); }
  });

  for (const change of [
    "actor revoked",
    "approver revoked",
    "approver demoted",
    "other tenant",
    "other workspace",
    "policy changed",
    "consent revoked",
    "binding registry unavailable",
  ]) {
    it(`refuses ${change} after preparation`, async () => {
      const f = await fixture();
      try {
        await assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" });
        if (change === "consent revoked")
          f.raw.exec("UPDATE tenant_connections SET authorization_status='revoked'");
        if (change === "binding registry unavailable") f.raw.exec("DROP TABLE tenant_integrations");
        if (change === "actor revoked")
          f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor'");
        if (change === "approver revoked")
          f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='approver'");
        if (change === "approver demoted")
          f.raw.exec("UPDATE tenant_users SET role='member' WHERE principal_id='approver'");
        if (change === "other tenant") f.raw.exec("UPDATE tenant_users SET tenant_id='other'");
        if (change === "other workspace") f.raw.exec("UPDATE workspaces SET id='other'");
        if (change === "policy changed")
          f.raw
            .prepare("INSERT INTO governance_policy_snapshots(tenant_id,snapshot_json,created_at) VALUES (?,?,?)")
            .run("tenant", JSON.stringify({ ...f.policy, id: "changed" }), "2026-10-27");
        await expect(
          assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })
        ).rejects.toThrow();
      } finally {
        f.raw.close();
      }
    });
  }
  it("requires immutable actor identity and refuses unverified delegated execution", async () => {
    const f = await fixture();
    try {
      await expect(
        assertFreshExecutionAuthority({
          ...f,
          connectionsDb: f.db,
          plan: { ...f.plan, actorType: "agent" },
          approvedBy: "approver",
        })
      ).rejects.toThrow("plan_authority_mismatch");
      await expect(
        assertFreshExecutionAuthority({
          ...f,
          connectionsDb: f.db,
          decision: { ...f.decision, decision: "bounded_delegation" },
          approvedBy: "approver",
        })
      ).rejects.toThrow("verified_actor_delegation_required");
    } finally {
      f.raw.close();
    }
  });
  it("rechecks live connection state without selecting an alternate route", async () => {
    const f = await fixture();
    try {
      const fabric = new CapabilityFabric(
        createCanonicalRegistry(),
        new StaticConnectionLookup([{ ...f.connection, status: "revoked" }]),
        new StaticPolicySource(f.policy)
      );
      await expect(
        assertFreshExecutionAuthority({ ...f, fabric, connectionsDb: f.db, approvedBy: "approver" })
      ).rejects.toThrow("execution_binding_unavailable");
    } finally {
      f.raw.close();
    }
  });
  it("does not reuse the membership row id as a different verified principal", async () => {
    const f = await fixture();
    try {
      f.raw.exec(
        "UPDATE tenant_users SET id='actor',principal_id='someone-else' WHERE principal_id='actor'"
      );
      await expect(
        assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })
      ).rejects.toThrow("active_membership_required");
    } finally {
      f.raw.close();
    }
  });
});

describe("fresh execution binds immutable policy contents", () => {
  it.each([{ decisionTtlSeconds: 1 }, { evidenceRequirements: ["new-required-proof"] }])(
    "rejects changed policy contents under the same id: %j",
    async (change) => {
      const f = await fixture();
      try {
        await assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" });
        f.raw
          .prepare("INSERT INTO governance_policy_snapshots(tenant_id,snapshot_json,created_at) VALUES (?,?,?)")
          .run("tenant", JSON.stringify({ ...f.policy, ...change }), "2026-10-27");
        await expect(
          assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })
        ).rejects.toThrow("policy_authority_changed");
      } finally {
        f.raw.close();
      }
    }
  );
  it("requires legacy decisions to be prepared again", async () => {
    const f = await fixture();
    try {
      const { policySnapshotHash: _, ...decision } = f.decision;
      await expect(
        assertFreshExecutionAuthority({
          ...f,
          decision,
          connectionsDb: f.db,
          approvedBy: "approver",
        })
      ).rejects.toThrow("policy_authority_changed");
    } finally {
      f.raw.close();
    }
  });
  it.each(["{malformed", "{}", "null"])(
    "does not replace corrupt custom policy %j with defaults",
    async (snapshot) => {
      const f = await fixture();
      try {
        f.raw
          .prepare("INSERT INTO governance_policy_snapshots(tenant_id,snapshot_json,created_at) VALUES (?,?,?)")
          .run("tenant", snapshot, "2026-10-27");
        await expect(
          assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })
        ).rejects.toThrow("Invalid persisted governance policy");
      } finally {
        f.raw.close();
      }
    }
  );
});

it("refuses policy content changing between current-state read and re-resolution", async () => {
  const f = await fixture();
  try {
    const policy = { ...f.policy, evidenceRequirements: ["changed-mid-flight"] };
    const fabric = new CapabilityFabric(
      createCanonicalRegistry(),
      new StaticConnectionLookup([f.connection]),
      new StaticPolicySource(policy)
    );
    await expect(
      assertFreshExecutionAuthority({ ...f, fabric, connectionsDb: f.db, approvedBy: "approver" })
    ).rejects.toThrow("execution_policy_changed");
  } finally {
    f.raw.close();
  }
});


it("accepts the exact immutable plan workspace even when another workspace was created first", async () => {
  const f = await fixture();
  try {
    f.raw.exec("INSERT INTO workspaces VALUES ('older-workspace','tenant','2020-01-01')");
    await expect(assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })).resolves.toBeUndefined();
    f.raw.exec("UPDATE workspaces SET tenant_id='other' WHERE id='workspace'");
    await expect(assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })).rejects.toThrow("workspace_authority_changed");
  } finally { f.raw.close(); }
});

it.each(["disabled", "missing"])("denies a %s tenant during preflight despite active members", async (state) => {
  const f = await fixture();
  try {
    if (state === "disabled") f.raw.exec("UPDATE tenants SET status='disabled'");
    else f.raw.exec("DELETE FROM tenants");
    await expect(assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })).rejects.toThrow("active_membership_required");
  } finally { f.raw.close(); }
});

it.each(["tenant disabled", "actor revoked", "actor demoted", "approver revoked", "approver demoted", "workspace moved"])("rechecks %s after asynchronous binding resolution", async (change) => {
  const f = await fixture({ actorRole: "Owner" });
  try {
    const original = f.fabric.prepareAction.bind(f.fabric);
    vi.spyOn(f.fabric, "prepareAction").mockImplementation(async (request) => {
      const result = await original(request);
      if (change === "tenant disabled") f.raw.exec("UPDATE tenants SET status='disabled'");
      if (change === "actor revoked") f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='actor'");
      if (change === "actor demoted") f.raw.exec("UPDATE tenant_users SET role='Member' WHERE principal_id='actor'");
      if (change === "approver revoked") f.raw.exec("UPDATE tenant_users SET status='revoked' WHERE principal_id='approver'");
      if (change === "approver demoted") f.raw.exec("UPDATE tenant_users SET role='Member' WHERE principal_id='approver'");
      if (change === "workspace moved") f.raw.exec("UPDATE workspaces SET tenant_id='other'");
      return result;
    });
    await expect(assertFreshExecutionAuthority({ ...f, connectionsDb: f.db, approvedBy: "approver" })).rejects.toThrow();
  } finally { f.raw.close(); }
});
