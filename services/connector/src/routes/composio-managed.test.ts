import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../index";

const env = {
  GATEWAY_CONNECTOR_AUTH_SECRET: "gateway-test",
  COMPOSIO_API_KEY: "ak_composio_test",
  COMPOSIO_BASE_URL: "https://composio.test/api/v3.1",
  COMPOSIO_CALLBACK_URL: "https://platform.spineworkspace.com/integrate?broker=composio",
  MANAGED_CONNECTION_ENVIRONMENT: "development",
} as unknown as Parameters<typeof worker.fetch>[1];
const user = `sw1_${"a".repeat(40)}`;

function send(action: string, body: unknown, overrides: Record<string, unknown> = {}, secret = "gateway-test") {
  return worker.fetch(
    new Request(`https://connector.test/internal/composio/managed/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-iw-gateway-auth": secret },
      body: JSON.stringify(body),
    }),
    { ...env, ...overrides } as typeof env,
    {} as ExecutionContext
  );
}

function fixture() {
  let configs = [{ id: "ac_github1", status: "ENABLED", auth_scheme: "OAUTH2", toolkit: { slug: "github" } }];
  let accounts: unknown[] = [];
  let onLink = () => {};
  const linkBodies: unknown[] = [];
  const deletes: string[] = [];
  const revokeFlags: (string | null)[] = [];
  const keepAfterDelete = new Set<string>();
  const noRevokeJob = new Set<string>();
  const failDelete = new Map<string, number>();
  const nativeCalls: string[] = [];
  // Per-account native revoke behaviour; default: Composio reports both tokens revoked.
  const nativeReply = new Map<string, () => Response>();
  let beforeDelete: (id: string) => void = () => {};
  let listFailsAfter = Number.POSITIVE_INFINITY;
  let lists = 0;
  // Optional override of one page: given the cursor and the default page, return another answer.
  let pageHook: ((cursor: string | null, page: { items: unknown[]; next_cursor: string | null }) => Response | null) | null = null;
  const events: string[] = [];
  const fetcher = vi.fn(async (input: string | Request, init?: RequestInit) => {
    expect(init?.redirect).toBe("manual");
    expect(new Headers(init?.headers).get("x-api-key")).toBe("ak_composio_test");
    const url = new URL(typeof input === "string" ? input : input.url);
    if (url.pathname === "/api/v3.1/auth_configs") {
      const wanted = new Set((url.searchParams.get("toolkit_slug") ?? "").split(","));
      return Response.json({ items: configs.filter((item) => wanted.has(item.toolkit.slug)) });
    }
    if (url.pathname === "/api/v3.1/connected_accounts") {
      expect(url.searchParams.get("user_ids")).toBe(user);
      lists += 1;
      const cursor = url.searchParams.get("cursor");
      events.push(`list:${cursor ?? "first"}`);
      if (lists > listFailsAfter) return new Response("unavailable", { status: 503 });
      const statuses = url.searchParams.get("statuses");
      // Newest-first and cursor-paginated by `limit`, like the live API.
      const filtered = (accounts as { status: string }[]).filter((item) => !statuses || item.status === statuses);
      const limit = Number(url.searchParams.get("limit") ?? 20);
      const offset = cursor ? Number(cursor.slice(1)) : 0;
      const page = {
        items: filtered.slice(offset, offset + limit),
        next_cursor: offset + limit < filtered.length ? `c${offset + limit}` : null,
      };
      return pageHook?.(cursor, page) ?? Response.json(page);
    }
    const native = /^\/api\/v3\.1\/connected_accounts\/([A-Za-z0-9_-]+)\/revoke$/.exec(url.pathname);
    if (native && init?.method === "POST") {
      nativeCalls.push(native[1]);
      const custom = nativeReply.get(native[1]);
      if (custom) return custom();
      accounts = (accounts as { id: string; status: string }[]).map((item) =>
        item.id === native[1] ? { ...item, status: "REVOKED" } : item
      );
      return Response.json({ revoked_tokens: ["access_token", "refresh_token"], connected_account: { id: native[1], status: "REVOKED" } });
    }
    const deleting = /^\/api\/v3\.1\/connected_accounts\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
    if (deleting && init?.method === "DELETE") {
      events.push(`delete:${deleting[1]}`);
      beforeDelete(deleting[1]);
      const failure = failDelete.get(deleting[1]);
      if (failure) return new Response("failed", { status: failure });
      deletes.push(deleting[1]);
      revokeFlags.push(url.searchParams.get("revoke_on_delete"));
      if (!keepAfterDelete.has(deleting[1]))
        accounts = (accounts as { id: string }[]).filter((item) => item.id !== deleting[1]);
      return Response.json(noRevokeJob.has(deleting[1]) ? { success: true } : { success: true, revoke_job_id: `rj_${deleting[1]}` });
    }
    if (url.pathname === "/api/v3.1/connected_accounts/link") {
      linkBodies.push(JSON.parse(String(init?.body)));
      onLink();
      return Response.json(
        {
          link_token: "lt_secret",
          redirect_url: "https://connect.composio.dev/link/lt_secret",
          expires_at: "2099-01-01T00:00:00Z",
          connected_account_id: "ca_private",
        },
        { status: 201 }
      );
    }
    return new Response("not found", { status: 404 });
  });
  vi.stubGlobal("fetch", fetcher);
  return {
    fetcher,
    linkBodies,
    deletes,
    revokeFlags,
    keepAfterDelete,
    noRevokeJob,
    failDelete,
    nativeCalls,
    nativeReply,
    beforeDelete: (fn: (id: string) => void) => (beforeDelete = fn),
    failListsAfter: (count: number) => (listFailsAfter = count),
    pageHook: (hook: typeof pageHook) => (pageHook = hook),
    events,
    accounts: () => accounts as { id: string; status: string }[],
    setConfigs: (next: typeof configs) => (configs = next),
    setAccounts: (next: unknown[]) => (accounts = next),
    onLink: (fn: () => void) => (onLink = fn),
  };
}

async function revision(slug = "github") {
  const response = await send("catalog", { providers: [slug], environment: "development" });
  return ((await response.json()) as { providers: { configurationVersion?: string }[] }).providers[0]
    .configurationVersion!;
}

afterEach(() => vi.unstubAllGlobals());

describe("Composio managed broker", () => {
  it("refuses callers without the Gateway secret and unconfigured runtimes", async () => {
    fixture();
    expect((await send("catalog", {}, {}, "wrong")).status).toBe(403);
    expect((await send("catalog", {}, { COMPOSIO_API_KEY: "" })).status).toBe(503);
    expect((await send("nope", {})).status).toBe(404);
  });

  it("publishes a configuration revision only for exactly one enabled auth config", async () => {
    const f = fixture();
    const first = await revision();
    expect(first).toMatch(/^composio-personal-v1:[a-f0-9]{64}$/);
    f.setConfigs([
      { id: "ac_github1", status: "ENABLED", auth_scheme: "OAUTH2", toolkit: { slug: "github" } },
      { id: "ac_github2", status: "ENABLED", auth_scheme: "OAUTH2", toolkit: { slug: "github" } },
    ]);
    const body = (await (await send("catalog", { providers: ["github", "slack"], environment: "development" })).json()) as {
      providers: { id: string; configurationVersion?: string }[];
    };
    expect(body.providers).toEqual([{ id: "github" }, { id: "slack" }]);
    f.setConfigs([{ id: "ac_github3", status: "ENABLED", auth_scheme: "OAUTH2", toolkit: { slug: "github" } }]);
    expect(await revision()).not.toBe(first);
  });

  it("returns a Connect Link for the pseudonymous user and never the link token", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    const response = await send("authorize", { providerId: "github", environment: "development", user, version: 1, configurationVersion });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, string>;
    expect(body).toEqual({
      redirectUrl: "https://connect.composio.dev/link/lt_secret",
      expiresAt: "2099-01-01T00:00:00.000Z",
      configurationVersion,
    });
    expect(JSON.stringify(body)).not.toContain("ca_private");
    expect(f.linkBodies).toEqual([
      { auth_config_id: "ac_github1", user_id: user, callback_url: env.COMPOSIO_CALLBACK_URL },
    ]);
  });

  it("rejects a stale revision, a replaced config mid-flight and a non-HTTPS callback", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    const stale = `composio-personal-v1:${"0".repeat(64)}`;
    expect((await send("authorize", { providerId: "github", environment: "development", user, version: 1, configurationVersion: stale })).status).toBe(409);
    f.onLink(() => f.setConfigs([{ id: "ac_other", status: "ENABLED", auth_scheme: "OAUTH2", toolkit: { slug: "github" } }]));
    expect((await send("authorize", { providerId: "github", environment: "development", user, version: 1, configurationVersion })).status).toBe(409);
    f.setConfigs([{ id: "ac_github1", status: "ENABLED", auth_scheme: "OAUTH2", toolkit: { slug: "github" } }]);
    f.onLink(() => {});
    const insecure = await send(
      "authorize",
      { providerId: "github", environment: "development", user, version: 1, configurationVersion },
      { COMPOSIO_CALLBACK_URL: "http://platform.test/integrate" }
    );
    expect(insecure.status).toBe(503);
  });

  it("maps connected-account status to the managed-connection states", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    const state = async () =>
      ((await (await send("status", { providerId: "github", environment: "development", user, version: 1, configurationVersion })).json()) as { state: string }).state;
    expect(await state()).toBe("not_connected");
    f.setAccounts([{ id: "ca_1", status: "INITIATED", toolkit: { slug: "github" }, auth_config: { id: "ac_github1" } }]);
    expect(await state()).toBe("not_connected");
    f.setAccounts([{ id: "ca_1", status: "ACTIVE", is_disabled: false, toolkit: { slug: "github" }, auth_config: { id: "ac_github1" } }]);
    expect(await state()).toBe("authorized");
    f.setAccounts([{ id: "ca_1", status: "EXPIRED", toolkit: { slug: "github" }, auth_config: { id: "ac_github1" } }]);
    expect(await state()).toBe("reauthorization_required");
    f.setAccounts([{ id: "ca_1", status: "ACTIVE", is_disabled: true, toolkit: { slug: "github" }, auth_config: { id: "ac_github1" } }]);
    expect(await state()).toBe("reauthorization_required");
    // An older active account behind 25 newer abandoned attempts is still authorized.
    f.setAccounts([
      ...Array.from({ length: 25 }, (_, index) => ({ id: `ca_new${index}`, status: index % 2 ? "INITIATED" : "EXPIRED", toolkit: { slug: "github" }, auth_config: { id: "ac_github1" } })),
      { id: "ca_old", status: "ACTIVE", is_disabled: false, toolkit: { slug: "github" }, auth_config: { id: "ac_github1" } },
    ]);
    expect(await state()).toBe("authorized");
  });

  const revokeInput = async (configurationVersion: string) => ({ providerId: "github", environment: "development", user, version: 3, configurationVersion });
  const account = (id: string, status: string, extra: Record<string, unknown> = {}) => ({ id, status, toolkit: { slug: "github" }, auth_config: { id: "ac_github1" }, ...extra });
  type Report = {
    state: string;
    broker: { accountsFound: number; accountsDeleted: number; remaining: number | null; verifiedAt: string | null };
    provider: { accountsWithCredentials: number; outcomes: Record<string, number>; jobsRequested: number; tokensRevoked: string[]; reportedAt: string | null };
    configurationVersion: string;
  };
  const revokeNow = async (configurationVersion: string) => {
    const response = await send("revoke", await revokeInput(configurationVersion));
    return { status: response.status, body: (await response.json()) as Report };
  };

  it("revokes at the provider first, then deletes every account, and confirms none is left", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([
      account("ca_active", "ACTIVE", { is_disabled: false }),
      account("ca_expired", "EXPIRED"),
      // A grant made under a replaced auth config is revoked too.
      account("ca_oldconfig", "ACTIVE", { auth_config: { id: "ac_retired" } }),
    ]);
    const order: string[] = [];
    f.beforeDelete((id) => order.push(`delete:${id}:native=${f.nativeCalls.includes(id)}`));
    const { status, body } = await revokeNow(configurationVersion);
    expect(status).toBe(200);
    expect(body.state).toBe("not_connected");
    expect(body.configurationVersion).toBe(configurationVersion);
    expect(body.broker).toMatchObject({ accountsFound: 3, accountsDeleted: 3, remaining: 0 });
    expect(Date.parse(body.broker.verifiedAt!)).not.toBeNaN();
    expect(body.provider).toMatchObject({ accountsWithCredentials: 3, jobsRequested: 3, tokensRevoked: ["access_token", "refresh_token"] });
    expect(body.provider.outcomes.revoked).toBe(3);
    expect(Date.parse(body.provider.reportedAt!)).not.toBeNaN();
    // Native revoke precedes each deletion; every deletion still asks for Composio's fallback job.
    expect(order.every((entry) => entry.endsWith("native=true"))).toBe(true);
    expect(f.revokeFlags).toEqual(["true", "true", "true"]);
    // Counts and token type names only: no account or job ids cross back.
    expect(JSON.stringify(body)).not.toMatch(/ca_|rj_/);
  });

  it("deletes an unfinished Connect Link without a provider revoke, so it can never complete", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_link", "INITIATED")]);
    const { body } = await revokeNow(configurationVersion);
    expect(f.nativeCalls).toEqual([]);
    expect(f.deletes).toEqual(["ca_link"]);
    expect(body.state).toBe("not_connected");
    expect(body.provider).toMatchObject({ accountsWithCredentials: 0, outcomes: expect.objectContaining({ not_applicable: 1 }) });
  });

  it("catches an account that appears while removal runs, such as a late Connect Link", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_first", "ACTIVE")]);
    // The person completes an older Connect Link while the first account is being deleted.
    f.beforeDelete((id) => {
      if (id === "ca_first") f.setAccounts([...f.accounts(), account("ca_late", "ACTIVE")]);
    });
    const { body } = await revokeNow(configurationVersion);
    expect(f.nativeCalls).toEqual(["ca_first", "ca_late"]);
    expect(f.deletes).toEqual(["ca_first", "ca_late"]);
    expect(body).toMatchObject({ state: "not_connected", broker: { accountsFound: 2, accountsDeleted: 2, remaining: 0 } });
  });

  it.each([
    ["unsupported", 400],
    ["not_revokable", 409],
    ["failed", 500],
  ] as const)("records a native revoke answered %s, and still removes the account", async (outcome, httpStatus) => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_1", "ACTIVE")]);
    f.nativeReply.set("ca_1", () => new Response("no", { status: httpStatus }));
    const { status, body } = await revokeNow(configurationVersion);
    expect(status).toBe(200);
    expect(body.state).toBe("not_connected");
    expect(body.provider.outcomes[outcome]).toBe(1);
    expect(body.provider.outcomes.revoked).toBe(0);
    expect(body.provider.tokensRevoked).toEqual([]);
    expect(body.provider.reportedAt).toBeNull();
    // Composio's background fallback was still requested on deletion.
    expect(body.provider.jobsRequested).toBe(1);
  });

  it.each([
    ["an empty revoked_tokens list", { revoked_tokens: [], connected_account: { id: "ca_1", status: "REVOKED" } }],
    ["another account's id", { revoked_tokens: ["access_token"], connected_account: { id: "ca_other", status: "REVOKED" } }],
    ["a status other than REVOKED", { revoked_tokens: ["access_token"], connected_account: { id: "ca_1", status: "ACTIVE" } }],
    ["a malformed body", { ok: true }],
  ])("treats a 200 native revoke with %s as incomplete, not revoked", async (_label, reply) => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_1", "ACTIVE")]);
    f.nativeReply.set("ca_1", () => Response.json(reply));
    const { body } = await revokeNow(configurationVersion);
    expect(body.provider.outcomes.incomplete).toBe(1);
    expect(body.provider.outcomes.revoked).toBe(0);
    expect(body.provider.reportedAt).toBeNull();
    // Token names from a non-evidential answer are not reported as revoked.
    expect(body.provider.tokensRevoked).toEqual([]);
  });

  it("counts an account Composio already shows REVOKED without calling revoke again", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_done", "REVOKED")]);
    const { body } = await revokeNow(configurationVersion);
    expect(f.nativeCalls).toEqual([]);
    expect(f.deletes).toEqual(["ca_done"]);
    expect(body.provider).toMatchObject({ accountsWithCredentials: 1, outcomes: expect.objectContaining({ already_revoked: 1 }) });
  });

  it("is idempotent: a second run with nothing left reports nothing to do", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_1", "ACTIVE")]);
    await revokeNow(configurationVersion);
    const { body } = await revokeNow(configurationVersion);
    expect(body).toMatchObject({ state: "not_connected", broker: { accountsFound: 0, accountsDeleted: 0, remaining: 0 }, provider: { accountsWithCredentials: 0 } });
    expect(f.nativeCalls).toEqual(["ca_1"]);
  });

  it("counts which outcomes were deleted, so an unrevoked deleted account is never forgotten", async () => {
    // Codex P2 on #840: A's native revoke fails but A is deleted; B is revoked but not deleted.
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_a", "ACTIVE"), account("ca_b", "ACTIVE")]);
    f.nativeReply.set("ca_a", () => new Response("no", { status: 500 }));
    f.failDelete.set("ca_b", 500);
    const { body } = await revokeNow(configurationVersion);
    expect(body.state).toBe("unconfirmed");
    expect(body.provider.outcomes).toMatchObject({ failed: 1, revoked: 1 });
    expect((body.provider as unknown as { deletedByOutcome: Record<string, number> }).deletedByOutcome).toMatchObject({ failed: 1, revoked: 0 });
    // The retry sees only B, already REVOKED; A's unrevoked deletion is only in the first report.
    f.failDelete.delete("ca_b");
    const retry = await revokeNow(configurationVersion);
    expect(retry.body.provider.outcomes).toMatchObject({ already_revoked: 1, failed: 0 });
    expect((retry.body.provider as unknown as { deletedByOutcome: Record<string, number> }).deletedByOutcome).toMatchObject({ already_revoked: 1 });
  });

  describe("every page of accounts, or no claim of removal", () => {
    // The Codex P2 on #840: 100 undeletable FAILED accounts used to hide an ACTIVE account on
    // page 2, and the readback (first page only, FAILED excluded) reported not_connected.
    const crowded = (active: Record<string, unknown> = {}) => [
      ...Array.from({ length: 100 }, (_, index) => account(`ca_failed${index}`, "FAILED")),
      account("ca_hidden", "ACTIVE", active),
    ];
    const undeletable = (f: ReturnType<typeof fixture>) => {
      for (let index = 0; index < 100; index += 1) f.failDelete.set(`ca_failed${index}`, 500);
    };

    it("revokes and deletes an ACTIVE account beyond the first 100", async () => {
      const f = fixture();
      const configurationVersion = await revision();
      f.setAccounts(crowded());
      undeletable(f);
      const { body } = await revokeNow(configurationVersion);
      expect(f.nativeCalls).toEqual(["ca_hidden"]);
      expect(f.deletes).toEqual(["ca_hidden"]);
      expect(body.broker).toMatchObject({ accountsFound: 101, accountsDeleted: 1, remaining: 0 });
      // Only FAILED accounts, which never held a grant, are left.
      expect(body.state).toBe("not_connected");
    });

    it("reports an ACTIVE account beyond the first page that survives as remaining", async () => {
      const f = fixture();
      const configurationVersion = await revision();
      f.setAccounts(crowded());
      undeletable(f);
      f.failDelete.set("ca_hidden", 500);
      const { body } = await revokeNow(configurationVersion);
      expect(body.state).toBe("unconfirmed");
      expect(body.broker.remaining).toBe(1);
    });

    it("lists every page before deleting anything", async () => {
      const f = fixture();
      const configurationVersion = await revision();
      f.setAccounts(Array.from({ length: 150 }, (_, index) => account(`ca_${index}`, "ACTIVE")));
      await revokeNow(configurationVersion);
      const firstDelete = f.events.findIndex((event) => event.startsWith("delete:"));
      expect(f.events.slice(0, firstDelete)).toEqual(["list:first", "list:c100"]);
      expect(f.deletes).toHaveLength(150);
    });

    it.each([
      ["a repeated cursor", (cursor: string | null, page: { items: unknown[] }) => Response.json({ ...page, next_cursor: cursor ?? "c100" })],
      ["a malformed page", (cursor: string | null) => (cursor ? Response.json({ items: "nope" }) : null)],
      ["a malformed cursor", (cursor: string | null, page: { items: unknown[] }) => (cursor ? null : Response.json({ ...page, next_cursor: "not a\ncursor" }))],
      ["an oversized cursor", (cursor: string | null, page: { items: unknown[] }) => (cursor ? null : Response.json({ ...page, next_cursor: "c".repeat(513) }))],
      ["a non-string cursor", (cursor: string | null, page: { items: unknown[] }) => (cursor ? null : Response.json({ ...page, next_cursor: 100 }))],
      ["a page that times out", (cursor: string | null) => (cursor ? new Response("timeout", { status: 504 }) : null)],
      ["more pages than the bound", (cursor: string | null, page: { items: unknown[] }) => Response.json({ ...page, next_cursor: `c${Number((cursor ?? "c0").slice(1)) + 1}` })],
    ])("never reports removal after %s", async (_label, hook) => {
      const f = fixture();
      const configurationVersion = await revision();
      // Undeletable accounts keep a second page in place for every traversal, the readback included.
      f.setAccounts(Array.from({ length: 120 }, (_, index) => account(`ca_${index}`, "FAILED")));
      for (let index = 0; index < 120; index += 1) f.failDelete.set(`ca_${index}`, 500);
      f.pageHook(hook as Parameters<typeof f.pageHook>[0]);
      const { status, body } = await revokeNow(configurationVersion);
      expect(status).toBe(200);
      expect(body.state).toBe("unconfirmed");
      expect(body.broker).toMatchObject({ remaining: null, verifiedAt: null });
    });

    it("can confirm removal once a later complete readback finds nothing left", async () => {
      // Page 2 fails during the first round; the deletions then shrink the list to one page, so
      // the next round and the readback are complete and show nothing left.
      const f = fixture();
      const configurationVersion = await revision();
      f.setAccounts(Array.from({ length: 120 }, (_, index) => account(`ca_${index}`, "ACTIVE")));
      f.pageHook((cursor) => (cursor ? new Response("down", { status: 503 }) : null));
      const { body } = await revokeNow(configurationVersion);
      expect(f.deletes).toHaveLength(120);
      expect(body).toMatchObject({ state: "not_connected", broker: { accountsFound: 120, accountsDeleted: 120, remaining: 0 } });
    });

    it("stops a traversal at the bound instead of following cursors forever", async () => {
      const f = fixture();
      const configurationVersion = await revision();
      f.setAccounts([account("ca_1", "FAILED")]);
      f.pageHook((cursor, page) => Response.json({ ...page, next_cursor: `c${Number((cursor ?? "c0").slice(1)) + 1}` }));
      await revokeNow(configurationVersion);
      // Three rounds and one readback, each stopped at 20 pages.
      expect(f.events.filter((event) => event.startsWith("list:")).length).toBeLessThanOrEqual(4 * 20);
    });

    it("an incomplete readback after a complete cleanup is still unconfirmed", async () => {
      const f = fixture();
      const configurationVersion = await revision();
      f.setAccounts([account("ca_1", "ACTIVE")]);
      // The rounds list one page each; the readback's first page is then answered with a cursor
      // that leads to a failing page.
      f.pageHook((cursor, page) => {
        if (f.deletes.length === 0) return null;
        return cursor ? new Response("down", { status: 503 }) : Response.json({ ...page, next_cursor: "c100" });
      });
      const { body } = await revokeNow(configurationVersion);
      expect(f.deletes).toEqual(["ca_1"]);
      expect(body).toMatchObject({ state: "unconfirmed", broker: { accountsDeleted: 1, remaining: null, verifiedAt: null } });
    });
  });

  it("reports a deletion failure as unconfirmed, with the partial work it did", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_ok", "ACTIVE"), account("ca_stuck", "ACTIVE")]);
    f.failDelete.set("ca_stuck", 500);
    const { status, body } = await revokeNow(configurationVersion);
    expect(status).toBe(200);
    expect(body.state).toBe("unconfirmed");
    expect(body.broker).toMatchObject({ accountsFound: 2, accountsDeleted: 1, remaining: 1 });
    expect(body.provider.outcomes.revoked).toBe(2);
  });

  it("treats an account that is already gone at deletion as removed", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_gone", "ACTIVE")]);
    f.failDelete.set("ca_gone", 404);
    f.beforeDelete(() => f.setAccounts([]));
    const { body } = await revokeNow(configurationVersion);
    expect(body).toMatchObject({ state: "not_connected", broker: { accountsDeleted: 1, remaining: 0 } });
  });

  it("reports an active account that survives deletion as remaining", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_sticky", "ACTIVE")]);
    f.keepAfterDelete.add("ca_sticky");
    // The native revoke marks it REVOKED; make it come back ACTIVE to model a surviving grant.
    f.nativeReply.set("ca_sticky", () => Response.json({ revoked_tokens: ["access_token"], connected_account: { id: "ca_sticky", status: "REVOKED" } }));
    const { body } = await revokeNow(configurationVersion);
    expect(body.state).toBe("unconfirmed");
    expect(body.broker.remaining).toBe(1);
  });

  it("reports an unreadable final readback as unconfirmed, never as disconnected", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_1", "ACTIVE")]);
    // Round 1 and round 2 lists succeed; the final readback fails.
    f.failListsAfter(2);
    const { body } = await revokeNow(configurationVersion);
    expect(body.state).toBe("unconfirmed");
    expect(body.broker).toMatchObject({ accountsDeleted: 1, remaining: null, verifiedAt: null });
  });

  it("does not report Composio's job ids as provider evidence when deletion returns none", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([account("ca_nojob", "ACTIVE")]);
    f.noRevokeJob.add("ca_nojob");
    f.nativeReply.set("ca_nojob", () => new Response("no", { status: 400 }));
    const { body } = await revokeNow(configurationVersion);
    expect(body.state).toBe("not_connected");
    expect(body.provider).toMatchObject({ jobsRequested: 0, outcomes: expect.objectContaining({ unsupported: 1 }) });
  });

  it("refuses to put an unexpected account id into a URL path and reports it as remaining", async () => {
    const f = fixture();
    const configurationVersion = await revision();
    f.setAccounts([{ id: "../auth_configs/ac_github1", status: "ACTIVE", is_disabled: false, toolkit: { slug: "github" } }]);
    const { status, body } = await revokeNow(configurationVersion);
    expect(status).toBe(200);
    expect(f.deletes).toEqual([]);
    expect(f.nativeCalls).toEqual([]);
    expect(body).toMatchObject({ state: "unconfirmed", broker: { remaining: 1 } });
  });

  it("validates inputs and hides broker failures behind one error code", async () => {
    const f = fixture();
    expect((await send("authorize", { providerId: "github", environment: "development", user: "person-a", version: 1, configurationVersion: `composio-personal-v1:${"0".repeat(64)}` })).status).toBe(400);
    expect((await send("catalog", { providers: ["github"], environment: "production" })).status).toBe(409);
    f.fetcher.mockImplementationOnce(async () => new Response("boom ak_composio_test", { status: 500 }));
    const failed = await send("catalog", { providers: ["github"], environment: "development" });
    expect(failed.status).toBe(502);
    expect(await failed.text()).toBe(JSON.stringify({ error: "personal_provider_unavailable" }));
  });
});
