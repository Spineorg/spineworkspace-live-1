import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { URL as NodeURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  CONNECT_SERVICE_PATH,
  ORGANIZATION_INSTALLATION_PATH as BASE,
  type ConnectJob,
  type OrganizationInstallation,
} from "@spineworkspace/contracts";
import type { PipelineQueueMessage } from "@spineworkspace/types";
import {
  organizationInstallationConfig,
  routeConnectService,
  routeOrganizationInstallations,
  syncIntervalMs,
  type OrganizationInstallationAuthority,
} from "./organization-installations";

const OPERATOR_TENANT = "tenant-operator";
const ADMIN: OrganizationInstallationAuthority = {
  actorType: "human", actorId: "admin-a", tenantId: OPERATOR_TENANT, workspaceId: "workspace-a", role: "admin",
};
const MEMBER = { ...ADMIN, actorId: "member-a", role: "member" };
const OWNER_OTHER_WORKSPACE = { ...ADMIN, actorId: "owner-b", workspaceId: "workspace-b", role: "owner" };
const CUSTOMER_ADMIN = { ...ADMIN, actorId: "customer-admin", tenantId: "tenant-customer" };
const CONFIG = organizationInstallationConfig({
  CONNECT_OPERATOR_TENANT_ID: OPERATOR_TENANT,
  CONNECT_GITHUB_CONNECTOR_UID: "github/example-connector",
  CONNECT_GITHUB_OPERATOR_INSTALLATION_ID: "424242",
});
const INTERVAL = syncIntervalMs({ CONNECT_SYNC_INTERVAL_MINUTES: "360" });

const databases: DatabaseSync[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const sha = (value: string) => createHash("sha256").update(value).digest("hex");

function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec("PRAGMA foreign_keys = ON");
  raw.exec(readFileSync(new NodeURL("../../../sql-migrations/d1/041_organization_installations.sql", import.meta.url), "utf8"));
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: Array<string | number | null>) {
          return {
            async first() { return raw.prepare(sql).get(...args) ?? null; },
            async all() { return { success: true, results: raw.prepare(sql).all(...args) }; },
            async run() {
              const result = raw.prepare(sql).run(...args);
              return { success: true, meta: { changes: Number(result.changes) } };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
  let now = Date.parse("2026-11-12T10:00:00.000Z");
  const sent: PipelineQueueMessage[][] = [];
  let queueFails = false;
  const queue = {
    async sendBatch(messages: Iterable<{ body: PipelineQueueMessage }>) {
      if (queueFails) throw new Error("queue down");
      sent.push([...messages].map((message) => message.body));
    },
  };
  async function admin(path: string, method = "GET", body?: unknown, actor: OrganizationInstallationAuthority = ADMIN) {
    return routeOrganizationInstallations(new Request(`https://gateway.test${BASE}${path}`, {
      method,
      headers: { "content-type": "application/json", "x-tenant-id": "forged", "x-workspace-id": "forged" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }), db, actor, CONFIG, { now: () => now });
  }
  async function service(path: string, body: unknown) {
    return routeConnectService(new Request(`https://gateway.test${CONNECT_SERVICE_PATH}${path}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
    }), { db, queue: queue as unknown as Pick<Queue, "sendBatch">, syncIntervalMs: INTERVAL, now: () => now });
  }
  async function bind(actor = ADMIN) {
    const response = await admin("", "POST", { providerKey: "github" }, actor);
    return { response, body: (await response.json()) as { installation: OrganizationInstallation; error?: string } };
  }
  async function claim(limit = 1) {
    const response = await service("/jobs/claim", { limit });
    expect(response.status).toBe(200);
    return ((await response.json()) as { jobs: ConnectJob[] }).jobs;
  }
  return {
    raw, admin, service, bind, claim, sent,
    advance: (ms: number) => { now += ms; },
    failQueue: (value: boolean) => { queueFails = value; },
  };
}

function record(sourceId: string, overrides: Record<string, unknown> = {}) {
  return {
    entityType: "repository", sourceId, name: `example/${sourceId}`, observedAt: "2026-11-11T08:00:00.000Z",
    data: { full_name: `example/${sourceId}`, private: true }, ...overrides,
  };
}

/** Pipeline's scoped admission identity (pipeline-intake-hold.ts), recomputed. */
function admittedEventId(message: PipelineQueueMessage) {
  const envelopeHash = sha(JSON.stringify(message));
  return sha(JSON.stringify([message.tenant_id, message.metadata.workspace_id, message.metadata.trace_id, envelopeHash]));
}

describe("organization installation authority", () => {
  it("lets an operator-tenant admin bind the configured installation once, idempotently", async () => {
    const f = fixture();
    const first = await f.bind();
    expect(first.response.status).toBe(201);
    expect(first.body.installation).toMatchObject({
      tenantId: OPERATOR_TENANT, workspaceId: "workspace-a", providerKey: "github",
      connectorUid: "github/example-connector", installationId: "424242", source: "operator_installation",
      boundByActorId: "admin-a", enabled: true, version: 1, accountLogin: null,
      lastRun: { status: "never_run", at: null, completedAt: null, error: null },
    });
    expect(first.body.installation.syncRequestedAt).toBe("2026-11-12T10:00:00.000Z");
    const again = await f.bind();
    expect(again.response.status).toBe(200);
    expect(again.body.installation.id).toBe(first.body.installation.id);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM organization_installations").get()).toEqual({ n: 1 });
  });

  it("refuses members, customer tenants, other workspaces and missing configuration", async () => {
    const f = fixture();
    expect((await f.bind(MEMBER)).response.status).toBe(403);
    const customer = await f.bind(CUSTOMER_ADMIN);
    expect(customer.response.status).toBe(403);
    expect(customer.body.error).toBe("installation_flow_required");
    const { body } = await f.bind();
    // The same installation can never feed a second workspace.
    const second = await f.bind(OWNER_OTHER_WORKSPACE);
    expect(second.response.status).toBe(409);
    expect(second.body.error).toBe("installation_already_bound");
    for (const actor of [OWNER_OTHER_WORKSPACE, CUSTOMER_ADMIN]) {
      expect((await f.admin(`/${body.installation.id}/disable`, "POST", {}, actor)).status).toBe(404);
      const listed = await f.admin("", "GET", undefined, actor);
      expect(((await listed.json()) as { installations: unknown[] }).installations).toEqual([]);
    }
    const unconfigured = await routeOrganizationInstallations(new Request(`https://gateway.test${BASE}`, {
      method: "POST", body: JSON.stringify({ providerKey: "github" }),
    }), {} as D1Database, ADMIN, organizationInstallationConfig({}));
    expect(unconfigured.status).toBe(503);
    for (const bad of [{}, { providerKey: "notion" }, { providerKey: "github", installationId: "999" }]) {
      expect((await f.admin("", "POST", bad)).status, JSON.stringify(bad)).toBe(400);
    }
  });

  it("versions every authority change and keeps repeats idempotent", async () => {
    const f = fixture();
    const { body } = await f.bind();
    const id = body.installation.id;
    const disabled = (await (await f.admin(`/${id}/disable`, "POST", {})).json()) as { installation: OrganizationInstallation };
    expect(disabled.installation).toMatchObject({ enabled: false, version: 2, syncRequestedAt: null });
    const repeat = (await (await f.admin(`/${id}/disable`, "POST", {})).json()) as { installation: OrganizationInstallation };
    expect(repeat.installation.version).toBe(2);
    expect((await f.admin(`/${id}/sync`, "POST", {})).status).toBe(409);
    expect((await f.admin(`/${id}/enable`, "POST", {}, MEMBER)).status).toBe(403);
    const enabled = (await (await f.admin(`/${id}/enable`, "POST", {})).json()) as { installation: OrganizationInstallation };
    expect(enabled.installation).toMatchObject({ enabled: true, version: 3, updatedByActorId: "admin-a" });
    expect((await f.admin(`/${id}/sync`, "POST", {})).status).toBe(202);
  });
});

describe("connect service surface", () => {
  it("leases one run at a time and resumes after the lease expires", async () => {
    const f = fixture();
    const { body } = await f.bind();
    const [job] = await f.claim();
    expect(job).toMatchObject({
      installationRef: body.installation.id, providerKey: "github", installationId: "424242", version: 1,
      pending: [
        { entityType: "repository", cursor: null }, { entityType: "task", cursor: null },
        { entityType: "pull_request", cursor: null },
      ],
    });
    expect(await f.claim()).toEqual([]);
    const accepted = await f.service(`/jobs/${job.installationRef}/intake`, {
      leaseId: job.leaseId, version: 1, entityType: "repository", cursor: null, nextCursor: "page:2",
      accountLogin: "Example-Org", records: [record("1"), record("2")],
    });
    expect(accepted.status).toBe(200);
    f.advance(5 * 60 * 1000);
    const [resumed] = await f.claim();
    expect(resumed.leaseId).not.toBe(job.leaseId);
    expect(resumed.pending[0]).toEqual({ entityType: "repository", cursor: "page:2" });
    // The old holder is refused once its lease is gone.
    const stale = await f.service(`/jobs/${job.installationRef}/intake`, {
      leaseId: job.leaseId, version: 1, entityType: "repository", cursor: "page:2", nextCursor: null, records: [],
    });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as { error: string }).error).toBe("lease_lost");
  });

  it("delivers deterministic, provenance-bearing envelopes and advances only after delivery", async () => {
    const f = fixture();
    const { body } = await f.bind();
    const [job] = await f.claim();
    const page = {
      leaseId: job.leaseId, version: 1, entityType: "repository", cursor: null, nextCursor: null,
      accountLogin: "Example-Org", records: [record("1")],
    };
    f.failQueue(true);
    const down = await f.service(`/jobs/${job.installationRef}/intake`, page);
    expect(down.status).toBe(503);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM organization_installation_cursors").get()).toEqual({ n: 0 });
    f.failQueue(false);
    expect((await f.service(`/jobs/${job.installationRef}/intake`, page)).status).toBe(200);
    const [message] = f.sent[0];
    expect(message).toMatchObject({
      source: "github", source_type: "connector_sync", tenant_id: OPERATOR_TENANT, stage: "analyze",
      payload: { entity_type: "repository", source_id: "1", _source_id: "1", _tenant_id: OPERATOR_TENANT },
      metadata: {
        workspace_id: "workspace-a", binding_id: body.installation.id,
        received_at: "2026-11-11T08:00:00.000Z", extracted_at: "2026-11-11T08:00:00.000Z",
        identity: { tenant_id: OPERATOR_TENANT, provider: "github", provider_account_id: "424242", provider_record_id: "1" },
      },
    });
    expect(message.metadata.trace_id).toMatch(/^orginst-[a-f0-9]{64}$/);
    // Re-sending the same page conflicts on position; nothing is delivered twice.
    expect((await f.service(`/jobs/${job.installationRef}/intake`, page)).status).toBe(409);
    expect(f.sent).toHaveLength(1);

    // A later sweep of unchanged content produces the same admitted event.
    for (const entityType of ["task", "pull_request"]) {
      expect((await f.service(`/jobs/${job.installationRef}/intake`, {
        leaseId: job.leaseId, version: 1, entityType, cursor: null, nextCursor: null, records: [],
      })).status).toBe(200);
    }
    expect((await f.service(`/jobs/${job.installationRef}/complete`, { leaseId: job.leaseId, version: 1, outcome: "completed" })).status).toBe(200);
    f.advance(INTERVAL + 1000);
    const [next] = await f.claim();
    expect((await f.service(`/jobs/${next.installationRef}/intake`, { ...page, leaseId: next.leaseId })).status).toBe(200);
    const [replayed] = f.sent[f.sent.length - 1];
    expect(replayed).toEqual(message);
    expect(admittedEventId(replayed)).toBe(admittedEventId(message));
    // Changed content is a new observation.
    f.raw.prepare("DELETE FROM organization_installation_cursors").run();
    expect((await f.service(`/jobs/${next.installationRef}/intake`, {
      ...page, leaseId: next.leaseId, records: [record("1", { data: { full_name: "example/1", private: false } })],
    })).status).toBe(200);
    const [changed] = f.sent[f.sent.length - 1];
    expect(changed.metadata.trace_id).not.toBe(message.metadata.trace_id);
  });

  it("refuses stale versions, disabled installations, account changes and malformed pages", async () => {
    const f = fixture();
    const { body } = await f.bind();
    const id = body.installation.id;
    const [job] = await f.claim();
    const page = (overrides: Record<string, unknown> = {}) => ({
      leaseId: job.leaseId, version: 1, entityType: "repository", cursor: null, nextCursor: "page:2",
      accountLogin: "Example-Org", records: [record("1")], ...overrides,
    });
    const malformed = [
      page({ entityType: "secrets" }),
      page({ records: [record("1", { entityType: "task" })] }),
      page({ records: [record("1", { observedAt: "2026-11-11T08:00:00Z" })] }),
      page({ records: [{ ...record("1"), token: "x" }] }),
      page({ records: [record("bad id with spaces")] }),
      page({ records: Array.from({ length: 101 }, (_, index) => record(String(index))) }),
      page({ nextCursor: null, cursor: null, extra: true }),
      page({ cursor: "page:1", nextCursor: "page:1" }),
      page({ accountLogin: "not a login" }),
    ];
    for (const bad of malformed) {
      expect((await f.service(`/jobs/${id}/intake`, bad)).status, JSON.stringify(bad).slice(0, 120)).toBe(400);
    }
    expect((await f.service(`/jobs/${id}/intake`, page({ cursor: "page:9" }))).status).toBe(409);
    expect((await f.service(`/jobs/${id}/intake`, page())).status).toBe(200);
    expect((await f.service(`/jobs/${id}/intake`, page({ cursor: "page:2", nextCursor: "page:3", accountLogin: "Other-Org" }))).status).toBe(409);
    expect(f.raw.prepare("SELECT account_login FROM organization_installations").get()).toEqual({ account_login: "Example-Org" });
    await f.admin(`/${id}/disable`, "POST", {});
    const disabled = await f.service(`/jobs/${id}/intake`, page({ cursor: "page:2", nextCursor: "page:3" }));
    expect(((await disabled.json()) as { error: string }).error).toBe("installation_disabled");
    await f.admin(`/${id}/enable`, "POST", {});
    const versioned = await f.service(`/jobs/${id}/intake`, page({ cursor: "page:2", nextCursor: "page:3" }));
    expect(((await versioned.json()) as { error: string }).error).toBe("binding_version_changed");
  });

  it("completes only full sweeps and schedules yielded and failed runs differently", async () => {
    const f = fixture();
    await f.bind();
    const [job] = await f.claim();
    const done = (entityType: string) => f.service(`/jobs/${job.installationRef}/intake`, {
      leaseId: job.leaseId, version: 1, entityType, cursor: null, nextCursor: null, records: [],
    });
    await done("repository");
    const incomplete = await f.service(`/jobs/${job.installationRef}/complete`, { leaseId: job.leaseId, version: 1, outcome: "completed" });
    expect(((await incomplete.json()) as { error: string }).error).toBe("run_incomplete");
    expect((await f.service(`/jobs/${job.installationRef}/complete`, { leaseId: job.leaseId, version: 1, outcome: "yielded" })).status).toBe(200);
    const [resumed] = await f.claim();
    expect(resumed.pending.map((item) => item.entityType)).toEqual(["task", "pull_request"]);
    expect((await f.service(`/jobs/${resumed.installationRef}/complete`, {
      leaseId: resumed.leaseId, version: 1, outcome: "failed", errorCode: "provider_rate_limited",
    })).status).toBe(200);
    expect(await f.claim()).toEqual([]);
    f.advance(31 * 60 * 1000);
    const [retry] = await f.claim();
    expect(retry.pending.map((item) => item.entityType)).toEqual(["task", "pull_request"]);
    for (const entityType of ["task", "pull_request"]) {
      await f.service(`/jobs/${retry.installationRef}/intake`, {
        leaseId: retry.leaseId, version: 1, entityType, cursor: null, nextCursor: null, records: [],
      });
    }
    expect((await f.service(`/jobs/${retry.installationRef}/complete`, { leaseId: retry.leaseId, version: 1, outcome: "completed" })).status).toBe(200);
    expect(f.raw.prepare("SELECT COUNT(*) AS n FROM organization_installation_cursors").get()).toEqual({ n: 0 });
    expect(f.raw.prepare("SELECT last_run_status, last_run_error FROM organization_installations").get())
      .toEqual({ last_run_status: "completed", last_run_error: null });
    expect(await f.claim()).toEqual([]);
    f.advance(INTERVAL + 1000);
    const [scheduled] = await f.claim();
    expect(scheduled.pending).toHaveLength(3);
    for (const bad of [{ outcome: "failed" }, { outcome: "completed", errorCode: "x" }, { outcome: "failed", errorCode: "Bad Code" }]) {
      expect((await f.service(`/jobs/${scheduled.installationRef}/complete`, { leaseId: scheduled.leaseId, version: 1, ...bad })).status).toBe(400);
    }
    // A superseded lease is refused before its body is considered.
    expect((await f.service(`/jobs/${retry.installationRef}/complete`, { leaseId: retry.leaseId, version: 1, outcome: "yielded" })).status).toBe(409);
  });

  it("rejects unknown routes, methods and claim sizes", async () => {
    const f = fixture();
    expect((await f.service("/jobs/claim", { limit: 6 })).status).toBe(400);
    expect((await f.service("/jobs/claim", { limit: 1, all: true })).status).toBe(400);
    expect((await f.service("/jobs/not-a-uuid/intake", {})).status).toBe(404);
    const get = await routeConnectService(new Request(`https://gateway.test${CONNECT_SERVICE_PATH}/jobs/claim`),
      { db: {} as D1Database, queue: undefined, syncIntervalMs: INTERVAL });
    expect(get.status).toBe(405);
  });
});
