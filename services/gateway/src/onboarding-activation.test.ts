import { describe, expect, it } from "vitest";
import {
  handleOnboardingActivation,
  hashActivationConfig,
  planActivationWrite,
  validateActivationConfig,
} from "./onboarding-activation";

const valid = {
  governancePosture: "standard",
  projectionDepth: "deep",
  agents: ["spine-twin", "governed-executor", "spine-twin"],
  memory: {
    personalMemory: true,
    workingMemoryRetentionDays: 7,
    organizationalPromotion: { mode: "review_required", approver: "reviewer" },
  },
};

describe("validateActivationConfig", () => {
  it("normalizes agents into a sorted unique list", () => {
    const result = validateActivationConfig(valid);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.config.agents).toEqual(["governed-executor", "spine-twin"]);
  });

  it("refuses automatic promotion into organizational memory", () => {
    const result = validateActivationConfig({
      ...valid,
      memory: { ...valid.memory, organizationalPromotion: { mode: "automatic", approver: "reviewer" } },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.issues).toContain("memory.organizationalPromotion.mode must be review_required");
    }
  });

  it("rejects empty agents, unknown posture and invalid ids", () => {
    expect(validateActivationConfig({ ...valid, agents: [] }).ok).toBe(false);
    expect(validateActivationConfig({ ...valid, governancePosture: "none" }).ok).toBe(false);
    expect(validateActivationConfig({ ...valid, agents: ["Bad Id"] }).ok).toBe(false);
    expect(validateActivationConfig(null).ok).toBe(false);
  });
});

describe("planActivationWrite", () => {
  it("starts at version 1, reuses identical intent, increments on change", async () => {
    const first = validateActivationConfig(valid);
    const changed = validateActivationConfig({ ...valid, projectionDepth: "summary" });
    if (!first.ok || !changed.ok) throw new Error("fixture invalid");
    const hash = await hashActivationConfig(first.config);
    const reordered = validateActivationConfig({ ...valid, agents: [...valid.agents].reverse() });
    if (!reordered.ok) throw new Error("fixture invalid");

    expect(planActivationWrite(null, hash)).toEqual({ kind: "insert", version: 1 });
    expect(await hashActivationConfig(reordered.config)).toBe(hash);
    expect(planActivationWrite({ version: 1, contentHash: hash }, hash)).toEqual({ kind: "reuse", version: 1 });
    expect(
      planActivationWrite({ version: 1, contentHash: hash }, await hashActivationConfig(changed.config))
    ).toEqual({ kind: "insert", version: 2 });
  });
});

/** Minimal D1 double: records inserts, returns the latest inserted row on read. */
function fakeDb() {
  const rows: Record<string, unknown>[] = [];
  const db = {
    rows,
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        async first() {
          const [tenantId, workspaceId] = args;
          const matching = rows.filter((r) => r.tenant_id === tenantId && r.workspace_id === workspaceId);
          return matching.sort((a, b) => Number(b.version) - Number(a.version))[0] ?? null;
        },
        async run() {
          if (sql.includes("INSERT INTO workspace_activations")) {
            const [workspace_id, version, tenant_id, actor_id, config_json, content_hash, created_at] = args;
            if (rows.some((r) => r.workspace_id === workspace_id && r.version === version)) {
              throw new Error("UNIQUE constraint failed");
            }
            rows.push({ workspace_id, version, tenant_id, actor_id, config_json, content_hash, created_at, status: "active" });
          }
          return { meta: { changes: 1 } };
        },
      };
      return stmt;
    },
  };
  return db;
}

describe("handleOnboardingActivation", () => {
  const resolveWorkspaceId = async () => "ws_1";
  const loadWorkRole = async () => "sales-rep";
  const owner = { tenantId: "t", actorId: "u", membershipRole: "owner" };
  const post = (config: unknown, extra: Record<string, unknown> = {}) =>
    new Request("https://gw/api/v1/onboarding/activation", {
      method: "POST",
      body: JSON.stringify({ config, ...extra }),
    });
  const get = () => new Request("https://gw/api/v1/onboarding/activation");

  it("requires a tenant and a store, and never reads scope from the body", async () => {
    const noTenant = await handleOnboardingActivation(
      post(valid, { tenantId: "other" }),
      { ...owner, tenantId: null },
      { resolveWorkspaceId, loadWorkRole, db: {} as D1Database },
      "*"
    );
    expect(noTenant.status).toBe(409);
    const noStore = await handleOnboardingActivation(post(valid), owner, { resolveWorkspaceId, loadWorkRole }, "*");
    expect(noStore.status).toBe(503);
  });

  it("returns 422 with issues for an invalid configuration", async () => {
    const response = await handleOnboardingActivation(
      post({ ...valid, agents: [] }),
      owner,
      { resolveWorkspaceId, loadWorkRole, db: fakeDb() as unknown as D1Database },
      "*"
    );
    expect(response.status).toBe(422);
  });

  it("forbids members from changing activation (403) but lets them read", async () => {
    const db = fakeDb();
    const deps = { resolveWorkspaceId, loadWorkRole, db: db as unknown as D1Database };
    await handleOnboardingActivation(post(valid), owner, deps, "*");
    const member = { ...owner, membershipRole: "member" };
    expect((await handleOnboardingActivation(post(valid), member, deps, "*")).status).toBe(403);
    expect((await handleOnboardingActivation(get(), member, deps, "*")).status).toBe(200);
  });

  it("derives the role server-side: a client role claim cannot unlock other domains", async () => {
    const db = fakeDb();
    const response = await handleOnboardingActivation(
      post({ ...valid, agents: ["finance-twin"] }, { role: "finance" }),
      owner,
      { resolveWorkspaceId, loadWorkRole, db: db as unknown as D1Database },
      "*"
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ unauthorized: ["finance-twin"] });
    expect(db.rows).toHaveLength(0);
  });

  it("always persists core agents and permits the role's specialists", async () => {
    const db = fakeDb();
    const response = await handleOnboardingActivation(
      post({ ...valid, agents: ["sales-twin"] }),
      owner,
      { resolveWorkspaceId, loadWorkRole, db: db as unknown as D1Database },
      "*"
    );
    expect(response.status).toBe(201);
    const { record } = (await response.json()) as { record: { config: { agents: string[] } } };
    expect(record.config.agents).toEqual(
      expect.arrayContaining(["sales-twin", "spine-twin", "hermes", "governed-executor", "triage-bot"])
    );
  });

  it("versions changes, is idempotent on retry, and reads back the persisted version", async () => {
    const db = fakeDb();
    const deps = { resolveWorkspaceId, loadWorkRole, db: db as unknown as D1Database };
    const first = await handleOnboardingActivation(post(valid), owner, deps, "*");
    const retry = await handleOnboardingActivation(post(valid), owner, deps, "*");
    const changed = await handleOnboardingActivation(
      post({ ...valid, memory: { ...valid.memory, workingMemoryRetentionDays: 30 } }),
      owner,
      deps,
      "*"
    );
    expect(first.status).toBe(201);
    expect(retry.status).toBe(200);
    expect(await retry.json()).toMatchObject({ idempotent: true, record: { version: 1 } });
    expect(changed.status).toBe(201);
    const readback = (await (await handleOnboardingActivation(get(), owner, deps, "*")).json()) as {
      record: { version: number; config: { memory: { workingMemoryRetentionDays: number } } };
    };
    expect(readback.record.version).toBe(2);
    expect(readback.record.config.memory.workingMemoryRetentionDays).toBe(30);
    expect(db.rows).toHaveLength(2);
  });

  it("isolates tenants: another tenant reads nothing", async () => {
    const db = fakeDb();
    const deps = { resolveWorkspaceId, loadWorkRole, db: db as unknown as D1Database };
    await handleOnboardingActivation(post(valid), owner, deps, "*");
    const other = await handleOnboardingActivation(get(), { ...owner, tenantId: "t2" }, deps, "*");
    expect(other.status).toBe(404);
  });
});
