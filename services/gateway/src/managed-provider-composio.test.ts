import { readFileSync } from "node:fs";
import { URL as NodeURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import {
  COMPOSIO_PROVIDER_PATH,
  MANAGED_PROVIDER_PATH,
  composioUserId,
  routeManagedProviders,
  type ManagedPlane,
} from "./managed-provider-connections";
import { routeManagedConnectionIntents } from "./managed-connection-intents";

const databases: DatabaseSync[] = [];
afterEach(() => databases.splice(0).forEach((db) => db.close()));

function fixture() {
  const raw = new DatabaseSync(":memory:");
  databases.push(raw);
  raw.exec(`CREATE TABLE tenant_users(id TEXT PRIMARY KEY,principal_id TEXT,tenant_id TEXT,role TEXT,status TEXT);
    CREATE TABLE workspaces(id TEXT PRIMARY KEY,tenant_id TEXT);
    INSERT INTO tenant_users VALUES('membership-a','person-a','tenant-a','member','active'),('membership-b','person-b','tenant-a','member','active');
    INSERT INTO workspaces VALUES('workspace-a','tenant-a'),('workspace-c','tenant-a');`);
  for (const file of ["031_managed_connection_intents.sql", "038_managed_connection_authorizations.sql", "044_managed_connection_revocations.sql"])
    raw.exec(readFileSync(new NodeURL(`../../../sql-migrations/d1/${file}`, import.meta.url), "utf8"));
  const db = {
    prepare(query: string) {
      return {
        bind(...values: (string | number | null)[]) {
          return {
            first: async () => raw.prepare(query).get(...values) ?? null,
            all: async () => ({ success: true, results: raw.prepare(query).all(...values) }),
            run: async () => ({ meta: { changes: Number(raw.prepare(query).run(...values).changes) } }),
            // For batch(): run inside the caller's transaction.
            __exec: () => ({ success: true, results: raw.prepare(query).all(...values) }),
          };
        },
      };
    },
    // D1 batch: one transaction, all or nothing, in order.
    async batch(statements: { __exec: () => unknown }[]) {
      raw.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.__exec());
        raw.exec("COMMIT");
        return results;
      } catch (error) {
        raw.exec("ROLLBACK");
        throw error;
      }
    },
  } as unknown as D1Database;
  const actor = { actorType: "human" as const, tenantId: "tenant-a", workspaceId: "workspace-a", actorId: "person-a" };
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  let redirectUrl = "https://connect.composio.dev/link/lt_1";
  let revokeReply: (() => Response | Promise<Response>) | null = null;
  let duringRevoke: (() => Promise<void>) | null = null;
  let duringAuthorize: (() => Promise<void>) | null = null;
  const composioVersion = `composio-personal-v1:${"c".repeat(64)}`;
  const nangoVersion = `nango-personal-v1:${"a".repeat(64)}`;
  const config = {
    environment: "development",
    secret: "gateway-private",
    connector: {
      async fetch(request: Request) {
        const path = new URL(request.url).pathname;
        const body = (await request.json()) as Record<string, unknown>;
        calls.push({ path, body });
        const plane = path.split("/")[2];
        const version = plane === "composio" ? composioVersion : nangoVersion;
        const action = path.split("/").pop();
        if (action === "catalog")
          return Response.json({
            providers: (body.providers as string[]).map((id) => ({ id, configurationVersion: version })),
          });
        if (action === "authorize" && duringAuthorize) {
          const hook = duringAuthorize;
          duringAuthorize = null;
          await hook();
        }
        if (action === "authorize")
          return Response.json(
            plane === "composio"
              ? { redirectUrl, expiresAt: "2099-01-01T00:00:00Z", configurationVersion: version }
              : { token: "nango-token", expiresAt: "2099-01-01T00:00:00Z", configurationVersion: version }
          );
        if (action === "revoke") {
          if (duringRevoke) {
            const hook = duringRevoke;
            duringRevoke = null;
            await hook();
          }
          return revokeReply ? revokeReply() : Response.json({ ...confirmedReport(), configurationVersion: version });
        }
        return Response.json({ state: "authorized", configurationVersion: version });
      },
    },
  };
  const call = (
    plane: ManagedPlane,
    suffix = "",
    options: { method?: string; body?: unknown; authority?: typeof actor } = {}
  ) =>
    routeManagedProviders(
      new Request(`https://gateway.test${plane === "composio" ? COMPOSIO_PROVIDER_PATH : MANAGED_PROVIDER_PATH}${suffix}`, {
        method: options.method ?? "GET",
        headers: { "content-type": "application/json" },
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      }),
      db,
      options.authority ?? actor,
      config,
      plane
    );
  return {
    raw,
    db,
    actor,
    calls,
    call,
    setRedirect: (url: string) => (redirectUrl = url),
    setRevokeReply: (reply: (() => Response | Promise<Response>) | null) => (revokeReply = reply),
    duringRevoke: (hook: () => Promise<void>) => (duringRevoke = hook),
    duringAuthorize: (hook: () => Promise<void>) => (duringAuthorize = hook),
    composioVersion,
    intent: () =>
      raw.prepare("SELECT id, enabled, version FROM managed_connection_intents WHERE provider_key = 'composio:github'").get() as { id: string; enabled: number; version: number },
    revocations: () =>
      raw.prepare("SELECT state, intent_version, report, completed_at FROM managed_connection_revocations ORDER BY started_at, id").all() as {
        state: string;
        intent_version: number;
        report: string;
        completed_at: string | null;
      }[],
  };
}

const NONE = { revoked: 0, already_revoked: 0, incomplete: 0, unsupported: 0, not_revokable: 0, failed: 0, not_applicable: 0 };
/** The Connector's report for a confirmed removal: one account, natively revoked, deleted. */
function confirmedReport(overrides: { state?: string; broker?: Record<string, unknown>; provider?: Record<string, unknown> } = {}) {
  const outcomes = { ...NONE, revoked: 1 };
  return {
    state: overrides.state ?? "not_connected",
    broker: { accountsFound: 1, accountsDeleted: 1, remaining: 0, verifiedAt: "2026-11-23T06:00:00.000Z", ...overrides.broker },
    provider: {
      accountsWithCredentials: 1,
      outcomes,
      deletedByOutcome: outcomes,
      jobsRequested: 1,
      tokensRevoked: ["access_token", "refresh_token"],
      reportedAt: "2026-11-23T06:00:00.000Z",
      ...overrides.provider,
    },
  };
}

describe("Composio managed plane", () => {
  it("stores a composio intent and hands back only a Connect Link", async () => {
    const f = fixture();
    const response = await f.call("composio", "/google_calendar/authorize", { method: "POST", body: {} });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      redirectUrl: "https://connect.composio.dev/link/lt_1",
      expiresAt: "2099-01-01T00:00:00Z",
    });
    expect(f.raw.prepare("SELECT provider_key, owner_actor_id FROM managed_connection_intents").get()).toEqual({
      provider_key: "composio:google_calendar",
      owner_actor_id: "person-a",
    });
    const authorize = f.calls.find((c) => c.path.endsWith("/authorize"))!;
    expect(authorize.path).toBe("/internal/composio/managed/authorize");
    expect(authorize.body.user).toBe(await composioUserId("development", f.actor));
    expect(authorize.body).not.toHaveProperty("subject");
    expect(JSON.stringify(authorize.body)).not.toMatch(/tenant-a|workspace-a|person-a/);
  });

  it("derives one stable pseudonymous user per environment, tenant, workspace and person", async () => {
    const f = fixture();
    const a = await composioUserId("development", f.actor);
    expect(a).toMatch(/^sw1_[a-f0-9]{40}$/);
    expect(await composioUserId("development", f.actor)).toBe(a);
    expect(await composioUserId("production", f.actor)).not.toBe(a);
    expect(await composioUserId("development", { ...f.actor, workspaceId: "workspace-c" })).not.toBe(a);
    expect(await composioUserId("development", { ...f.actor, actorId: "person-b" })).not.toBe(a);
  });

  it("keeps the Nango and Composio planes apart in one intent table", async () => {
    const f = fixture();
    await f.call("composio", "/github/authorize", { method: "POST", body: {} });
    await f.call("nango", "/github/authorize", { method: "POST", body: {} });
    const composio = (await (await f.call("composio")).json()) as { accounts: Record<string, unknown>[] };
    const nango = (await (await f.call("nango")).json()) as { accounts: Record<string, unknown>[] };
    expect(composio.accounts.map((a) => [a.providerId, a.broker, a.state])).toEqual([["github", "composio", "authorized"]]);
    expect(nango.accounts.map((a) => [a.providerId, a.broker])).toEqual([["github", "nango"]]);
    expect(f.calls.filter((c) => c.path === "/internal/composio/managed/status")).toHaveLength(1);
  });

  it("keeps Composio intents off the legacy unversioned mutation route", async () => {
    const f = fixture();
    await f.call("composio", "/github/authorize", { method: "POST", body: {} });
    const row = f.raw.prepare("SELECT id, enabled, version FROM managed_connection_intents").get() as { id: string; enabled: number; version: number };
    const legacy = await routeManagedConnectionIntents(
      new Request(`https://gateway.test/api/v1/managed-connection-intents/${row.id}/disable`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      }),
      f.db,
      f.actor
    );
    expect(legacy.status).toBe(409);
    expect(await legacy.json()).toEqual({ error: "personal_provider_route_required" });
    expect(f.raw.prepare("SELECT enabled, version FROM managed_connection_intents").get()).toEqual({ enabled: row.enabled, version: row.version });
  });

  const connect = (f: ReturnType<typeof fixture>) => f.call("composio", "/github/authorize", { method: "POST", body: {} });
  const revoke = (f: ReturnType<typeof fixture>, version: number) => f.call("composio", "/github/revoke", { method: "POST", body: { version } });
  const errorOf = async (response: Response) => ((await response.json()) as { error?: string }).error;

  it("closes Spine first, then revokes at the broker, then records the outcome with the claim", async () => {
    const f = fixture();
    await connect(f);
    const before = f.intent();
    let atBrokerCall: unknown;
    f.duringRevoke(async () => {
      // When Composio is called, execution is already closed and the claim is held.
      atBrokerCall = { intent: f.intent(), revocations: f.revocations().map((r) => [r.state, r.intent_version]) };
    });
    const response = await revoke(f, before.version);
    expect(response.status).toBe(200);
    expect(atBrokerCall).toEqual({
      intent: { ...before, enabled: 0, version: before.version + 1 },
      revocations: [["pending", before.version + 1]],
    });
    const body = (await response.json()) as { state: string; account: { state: string; version: number }; revocation: Record<string, unknown> };
    expect(body.state).toBe("revoked");
    expect(body.account).toMatchObject({ state: "disabled", version: before.version + 1 });
    expect(body.revocation).toMatchObject({ state: "revoked", intentVersion: before.version + 1, failure: null, report: confirmedReport() });
    expect(f.intent()).toEqual({ ...before, enabled: 0, version: before.version + 1 });
    const [stored] = f.revocations();
    expect(stored).toMatchObject({ state: "revoked", intent_version: before.version + 1 });
    expect(stored!.completed_at).not.toBeNull();
    // Counts and token types only: no account ids, job ids or tenant identifiers are stored.
    expect(stored!.report).not.toMatch(/ca_|rj_|tenant-a|person-a/);
    const call = f.calls.find((c) => c.path === "/internal/composio/managed/revoke")!;
    expect(call.body.user).toBe(await composioUserId("development", f.actor));
    expect(JSON.stringify(call.body)).not.toMatch(/tenant-a|workspace-a|person-a/);
  });

  it("refuses Connect during the revocation without touching the intent, and the revocation still completes", async () => {
    // The CodeRabbit Verify race on #840: a Connect while the broker is deleting used to move the
    // intent version, so the revocation failed after Composio had already removed the accounts.
    const f = fixture();
    await connect(f);
    const before = f.intent();
    let blocked: { status: number; error?: string; intent: unknown } | null = null;
    f.duringRevoke(async () => {
      const during = f.intent();
      const answer = await connect(f);
      blocked = { status: answer.status, error: await errorOf(answer), intent: f.intent() };
      expect(blocked.intent).toEqual(during);
    });
    const response = await revoke(f, before.version);
    expect(blocked).toMatchObject({ status: 409, error: "revocation_in_progress" });
    expect(response.status).toBe(200);
    expect(f.intent()).toEqual({ ...before, enabled: 0, version: before.version + 1 });
    // Connect works again only after the revocation was confirmed: a new lifecycle at a new version.
    expect((await connect(f)).status).toBe(200);
    expect(f.intent()).toMatchObject({ enabled: 1, version: before.version + 2 });
  });

  it("refuses disable and a second revocation while one runs, and disable is a no-op afterwards", async () => {
    const f = fixture();
    await connect(f);
    const before = f.intent();
    const during: Array<[number, string | undefined]> = [];
    f.duringRevoke(async () => {
      const current = f.intent();
      const disable = await f.call("composio", "/github/disable", { method: "POST", body: { version: current.version } });
      during.push([disable.status, await errorOf(disable)]);
      const again = await revoke(f, current.version);
      during.push([again.status, await errorOf(again)]);
    });
    expect((await revoke(f, before.version)).status).toBe(200);
    expect(during).toEqual([
      [409, "revocation_in_progress"],
      [409, "revocation_in_progress"],
    ]);
    const after = f.intent();
    const disable = await f.call("composio", "/github/disable", { method: "POST", body: { version: after.version } });
    expect(disable.status).toBe(200);
    // The recorded revocation still describes the current version.
    expect(f.intent()).toEqual(after);
    expect(f.calls.filter((c) => c.path.endsWith("/revoke"))).toHaveLength(1);
  });

  it("does not hand out a Connect Link that was being issued when revocation began", async () => {
    const f = fixture();
    await connect(f);
    const before = f.intent();
    // The first Connect's issuance window has passed, so a new Connect may issue a link.
    f.raw.prepare("UPDATE managed_connection_authorizations SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    // A Connect already past the intent write when the person removes the app in another tab.
    let revokedDuring = 0;
    f.duringAuthorize(async () => {
      revokedDuring = (await revoke(f, before.version)).status;
    });
    const late = await connect(f);
    expect(revokedDuring).toBe(200);
    expect(late.status).toBe(409);
    expect(await errorOf(late)).toBe("connection_intent_changed");
    expect(f.intent()).toEqual({ ...before, enabled: 0, version: before.version + 1 });
  });

  it("keeps Spine closed when the broker does not answer, then reconciles on retry", async () => {
    const f = fixture();
    await connect(f);
    const before = f.intent();
    f.setRevokeReply(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    const timedOut = await revoke(f, before.version);
    expect(timedOut.status).toBe(504);
    const body = (await timedOut.json()) as { error: string; retryAt: string };
    expect(body.error).toBe("revocation_pending");
    expect(Date.parse(body.retryAt)).toBeGreaterThan(Date.now());
    // Execution stays closed and nothing can reopen it while the claim holds.
    expect(f.intent()).toEqual({ ...before, enabled: 0, version: before.version + 1 });
    expect(f.revocations().map((r) => r.state)).toEqual(["pending"]);
    expect(await errorOf(await connect(f))).toBe("revocation_in_progress");
    expect(await errorOf(await revoke(f, before.version + 1))).toBe("revocation_in_progress");
    // The window ends (the Connector may have finished or died): a retry reconciles.
    f.raw.prepare("UPDATE managed_connection_revocations SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    expect(await errorOf(await connect(f))).toBe("revocation_incomplete");
    f.setRevokeReply(null);
    const retried = await revoke(f, before.version + 1);
    expect(retried.status).toBe(200);
    expect(f.revocations().map((r) => [r.state, r.intent_version])).toEqual([
      ["incomplete", before.version + 1],
      ["revoked", before.version + 2],
    ]);
    expect(JSON.parse(f.revocations()[0]!.report)).toMatchObject({ failure: "timeout", report: null });
  });

  it.each([
    ["a broker failure", () => Response.json({ error: "personal_provider_unavailable" }, { status: 502 }), "broker_unavailable"],
    ["a malformed report", () => Response.json({ state: "not_connected", configurationVersion: `composio-personal-v1:${"c".repeat(64)}` }), "invalid_reply"],
    ["a report for another configuration", () => Response.json({ ...confirmedReport(), configurationVersion: `composio-personal-v1:${"d".repeat(64)}` }), "invalid_reply"],
    ["a report claiming more deletions than accounts", () => Response.json({ ...confirmedReport({ broker: { accountsDeleted: 2 } }), configurationVersion: `composio-personal-v1:${"c".repeat(64)}` }), "invalid_reply"],
    ["a disconnection without a readback", () => Response.json({ ...confirmedReport({ broker: { verifiedAt: null } }), configurationVersion: `composio-personal-v1:${"c".repeat(64)}` }), "invalid_reply"],
  ])("records %s as incomplete and never reopens Spine", async (_label, reply, failure) => {
    const f = fixture();
    await connect(f);
    const before = f.intent();
    f.setRevokeReply(reply);
    const response = await revoke(f, before.version);
    expect(response.status).toBe(502);
    const body = (await response.json()) as { error: string; revocation: { state: string; failure: string } };
    expect(body.error).toBe("revocation_unconfirmed");
    expect(body.revocation).toMatchObject({ state: "incomplete", failure });
    expect(f.intent()).toEqual({ ...before, enabled: 0, version: before.version + 1 });
    expect(await errorOf(await connect(f))).toBe("revocation_incomplete");
  });

  it("records partial completion for recovery, then confirms on a retry", async () => {
    const f = fixture();
    await connect(f);
    const before = f.intent();
    // A was deleted although its native revoke failed; B was revoked but its deletion failed.
    const partial = confirmedReport({
      state: "unconfirmed",
      broker: { accountsFound: 2, accountsDeleted: 1, remaining: 1 },
      provider: {
        accountsWithCredentials: 2,
        outcomes: { ...NONE, revoked: 1, failed: 1 },
        deletedByOutcome: { ...NONE, failed: 1 },
      },
    });
    f.setRevokeReply(() => Response.json({ ...partial, configurationVersion: f.composioVersion }));
    const first = await revoke(f, before.version);
    expect(first.status).toBe(502);
    const stored = JSON.parse(f.revocations()[0]!.report) as { report: unknown; failure: unknown };
    expect(stored).toMatchObject({ report: partial, failure: null });
    // The retry sees only B, already REVOKED, and deletes it.
    f.setRevokeReply(() =>
      Response.json({
        ...confirmedReport({
          provider: {
            outcomes: { ...NONE, already_revoked: 1 },
            deletedByOutcome: { ...NONE, already_revoked: 1 },
            tokensRevoked: [],
            reportedAt: null,
          },
        }),
        configurationVersion: f.composioVersion,
      })
    );
    const retried = await revoke(f, before.version + 1);
    expect(retried.status).toBe(200);
    expect(f.revocations().map((r) => r.state)).toEqual(["incomplete", "revoked"]);
    expect(f.intent()).toMatchObject({ enabled: 0, version: before.version + 2 });
    // Codex P2 on #840: A's deletion without a revocation report is carried forward, so the
    // whole removal is not "every account reported revoked" although the retry alone would be.
    const body = (await retried.json()) as { revocation: { lifecycle: Record<string, unknown> } };
    expect(body.revocation.lifecycle).toMatchObject({
      attempts: 2,
      unaccountedAttempts: 0,
      accountsWithCredentials: 2,
      reportedRevoked: 1,
      outcomes: expect.objectContaining({ failed: 1, already_revoked: 1 }),
    });
  });

  it("keeps Spine closed when the Connector could not list every page of accounts", async () => {
    const f = fixture();
    await connect(f);
    const before = f.intent();
    // The Connector revoked and deleted what it could list, but a page failed: no readback.
    const incompleteListing = confirmedReport({
      state: "unconfirmed",
      broker: { accountsFound: 100, accountsDeleted: 1, remaining: null, verifiedAt: null },
      provider: {
        accountsWithCredentials: 1,
        outcomes: { ...NONE, revoked: 1, not_applicable: 99 },
        deletedByOutcome: { ...NONE, revoked: 1 },
      },
    });
    f.setRevokeReply(() => Response.json({ ...incompleteListing, configurationVersion: f.composioVersion }));
    const response = await revoke(f, before.version);
    expect(response.status).toBe(502);
    const body = (await response.json()) as { error: string; revocation: { state: string; report: { broker: unknown } } };
    expect(body.error).toBe("revocation_unconfirmed");
    expect(body.revocation.state).toBe("incomplete");
    expect(body.revocation.report.broker).toMatchObject({ remaining: null, verifiedAt: null });
    // Spine access stays disabled, nothing can reconnect, and a retry is the way out.
    expect(f.intent()).toEqual({ ...before, enabled: 0, version: before.version + 1 });
    expect(await errorOf(await connect(f))).toBe("revocation_incomplete");
    f.setRevokeReply(null);
    expect((await revoke(f, before.version + 1)).status).toBe(200);
    expect(f.intent()).toMatchObject({ enabled: 0 });
  });

  it("counts an attempt whose work is unknown, and keeps counting it on later retries", async () => {
    const f = fixture();
    await connect(f);
    const before = f.intent();
    f.setRevokeReply(() => {
      throw new DOMException("The operation timed out.", "TimeoutError");
    });
    expect((await revoke(f, before.version)).status).toBe(504);
    f.raw.prepare("UPDATE managed_connection_revocations SET expires_at = '2000-01-01T00:00:00.000Z'").run();
    f.setRevokeReply(null);
    const retried = (await (await revoke(f, before.version + 1)).json()) as { revocation: { lifecycle: Record<string, unknown> } };
    expect(retried.revocation.lifecycle).toMatchObject({ attempts: 2, unaccountedAttempts: 1, reportedRevoked: 1 });
  });

  it("shows each disabled Composio account's removal state, so an unfinished one can be retried", async () => {
    const f = fixture();
    await connect(f);
    const before = f.intent();
    const states = async () =>
      ((await (await f.call("composio")).json()) as { accounts: { state: string; revocation: string | null }[] }).accounts.map((a) => [a.state, a.revocation]);
    expect(await states()).toEqual([["authorized", null]]);
    f.setRevokeReply(() => Response.json({ error: "personal_provider_unavailable" }, { status: 502 }));
    await revoke(f, before.version);
    expect(await states()).toEqual([["disabled", "incomplete"]]);
    f.setRevokeReply(null);
    await revoke(f, before.version + 1);
    expect(await states()).toEqual([["disabled", "revoked"]]);
  });

  it("is idempotent once revoked: a retry at the current version re-checks the broker", async () => {
    const f = fixture();
    await connect(f);
    const { version } = f.intent();
    expect((await revoke(f, version)).status).toBe(200);
    const again = await revoke(f, version + 1);
    expect(again.status).toBe(200);
    expect(f.revocations().map((r) => [r.state, r.intent_version])).toEqual([
      ["revoked", version + 1],
      ["revoked", version + 2],
    ]);
    // A stale version from before the first revocation is refused without a broker call.
    const calls = f.calls.length;
    expect(await errorOf(await revoke(f, version))).toBe("connection_intent_changed");
    expect(f.calls.length).toBe(calls);
  });

  it("answers with versioned evidence: Composio-reported, never independently verified", async () => {
    const f = fixture();
    await connect(f);
    const { id, version } = f.intent();
    const ok = (await (await revoke(f, version)).json()) as { evidence: Record<string, unknown> };
    expect(ok.evidence).toMatchObject({
      contract: "connection-revocation-evidence",
      contractVersion: 1,
      connectionId: `managed_intent:${id}`,
      intentVersion: version + 1,
      spine: { execution: "disabled" },
      broker: { name: "composio", state: "disconnected", verifiedBy: "readback", remaining: 0 },
      provider: { state: "broker_reported", source: "composio_native_revoke", reportedRevoked: 1, verifiedAt: null },
      verification: { source: "gateway_revoke" },
    });
    expect(JSON.stringify(ok.evidence)).not.toMatch(/tenant-a|person-a|ca_|rj_/);
    // An unconfirmed run still answers with evidence, and it says so.
    f.setRevokeReply(() =>
      Response.json({
        ...confirmedReport({ state: "unconfirmed", broker: { remaining: 1 } }),
        configurationVersion: f.composioVersion,
      })
    );
    const failed = (await (await revoke(f, version + 1)).json()) as { error: string; evidence: Record<string, unknown> };
    expect(failed.error).toBe("revocation_unconfirmed");
    expect(failed.evidence).toMatchObject({ broker: { state: "unconfirmed", remaining: 1 }, spine: { execution: "disabled" } });
  });

  it("refuses revocation for a stale version, a missing intent, another person and the Nango plane", async () => {
    const f = fixture();
    await connect(f);
    const { version } = f.intent();
    expect((await revoke(f, version + 5)).status).toBe(409);
    expect((await f.call("composio", "/slack/revoke", { method: "POST", body: { version: 1 } })).status).toBe(404);
    const outsider = { ...f.actor, actorId: "person-z" };
    expect((await f.call("composio", "/github/revoke", { method: "POST", body: { version }, authority: outsider })).status).toBe(403);
    // Another member of the same tenant cannot reach this person's intent.
    const colleague = { ...f.actor, actorId: "person-b" };
    expect((await f.call("composio", "/github/revoke", { method: "POST", body: { version }, authority: colleague })).status).toBe(404);
    expect((await f.call("composio", "/github/revoke", { method: "GET" })).status).toBe(405);
    const nango = await f.call("nango", "/github/revoke", { method: "POST", body: { version: 1 } });
    expect(nango.status).toBe(409);
    expect(await nango.json()).toEqual({ error: "revocation_not_supported" });
    expect(f.calls.filter((c) => c.path.endsWith("/revoke"))).toHaveLength(0);
    expect(f.intent()).toMatchObject({ enabled: 1, version });
  });

  it("refuses a non-HTTPS Connect Link, a malformed slug and a non-member", async () => {
    const f = fixture();
    f.setRedirect("http://phish.example/link");
    expect((await f.call("composio", "/github/authorize", { method: "POST", body: {} })).status).toBe(502);
    expect((await f.call("composio", "/google-calendar/authorize", { method: "POST", body: {} })).status).toBe(409);
    const outsider = { ...f.actor, actorId: "person-z" };
    expect((await f.call("composio", "/github/authorize", { method: "POST", body: {}, authority: outsider })).status).toBe(403);
  });
});
