import { describe, expect, it, vi } from "vitest";

import {
  continuityScopeReferences,
  dispatchBridgeTool,
  entityMatchesContinuityScope,
  resolveWorkbenchContinuity,
} from "./continuity-bridge";

const { proposeMemoryMock } = vi.hoisted(() => ({ proposeMemoryMock: vi.fn() }));

vi.mock("./handlers/tools", async (importOriginal) => {
  const mod = await importOriginal<typeof import("./handlers/tools")>();
  return { ...mod, proposeMemory: proposeMemoryMock };
});

const log = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
};

describe("Continuity Bridge business context", () => {
  it("returns schema-valid empty continuity when the memory assembly is unavailable", async () => {
    const continuityFetch = vi.fn(async () =>
      Response.json({ error: "continuity_unavailable" }, { status: 503 })
    );

    const result = (await dispatchBridgeTool(
      "get_my_continuity",
      {},
      { CONTINUITY_MEMORY: { fetch: continuityFetch } } as any,
      {
        tenant_id: "tenant-123",
        user_id: "user-456",
        roles: ["member"],
        scope: "continuity:read",
      },
      log as any
    )) as any;

    expect(result.active_context).toEqual({});
    expect(result.continuity).toEqual({});
    expect(result.business_context).toEqual({ current_work: null });
  });

  it("returns schema-valid empty history continuity when the memory assembly is unavailable", async () => {
    const continuityFetch = vi.fn(async () =>
      Response.json({ error: "continuity_unavailable" }, { status: 503 })
    );

    const result = (await dispatchBridgeTool(
      "get_history",
      {},
      { CONTINUITY_MEMORY: { fetch: continuityFetch } } as any,
      {
        tenant_id: "tenant-123",
        user_id: "user-456",
        roles: ["member"],
        scope: "continuity:read",
      },
      log as any
    )) as any;

    expect(result.continuity).toEqual({});
    expect(result.active_context).toEqual(expect.objectContaining({ tenantId: "tenant-123" }));
  });

  it("returns partial business context when live signals are unavailable", async () => {
    const continuityFetch = vi.fn(async () => Response.json({ rows: [] }));
    const intelligenceFetch = vi.fn(async () =>
      Response.json({ error: "intelligence_unavailable" }, { status: 500 })
    );

    const result = (await dispatchBridgeTool(
      "get_business_context",
      { limit_per_class: 5 },
      {
        CONTINUITY: { fetch: continuityFetch },
        INTELLIGENCE: { fetch: intelligenceFetch },
      } as any,
      {
        tenant_id: "tenant-123",
        user_id: "user-456",
        roles: ["member"],
        scope: "continuity:read",
      },
      log as any
    )) as any;

    expect(result).toMatchObject({
      profile: {},
      goals: [],
      kpis: [],
      priorities: [],
      departments: [],
      products: [],
      active_work: [],
      live_signals: [],
    });
  });

  it("includes the authenticated user's governed business context in continuity", async () => {
    const continuityFetch = vi.fn(async () =>
      Response.json({
        role: "ACCOUNT_SUCCESS",
        twinContext: {
          role: "Account Success Manager",
          department: "CUSTOMER_SUCCESS",
          industry: "saas",
        },
        scopes: { org: [], team: [], role: [], personal: [] },
        generatedAt: "2026-08-06T00:00:00.000Z",
      })
    );

    const result = (await dispatchBridgeTool(
      "get_my_continuity",
      {},
      { CONTINUITY: { fetch: continuityFetch }, CONTINUITY_MEMORY: { fetch: continuityFetch } } as any,
      {
        tenant_id: "tenant-123",
        user_id: "user-456",
        roles: ["member"],
        scope: "continuity:read",
      },
      log as any
    )) as any;

    expect(result.business_context).toEqual({
      role: "ACCOUNT_SUCCESS",
      department: "CUSTOMER_SUCCESS",
      industry: "saas",
      current_work: null,
    });
    expect(result.authority).toEqual({
      tenant_id: "tenant-123",
      user_id: "user-456",
      role: "member",
    });
    expect(continuityFetch).toHaveBeenCalledOnce();
  });

  it("carries governed business context in the Workbench bundle used by Twin", async () => {
    const continuityFetch = vi.fn(async () =>
      Response.json({
        role: "ACCOUNT_SUCCESS",
        twinContext: {
          department: "CUSTOMER_SUCCESS",
          industry: "saas",
        },
        businessContext: {
          market_position: "leader",
          strategic_priority: "retention",
        },
        scopes: { org: [], team: [], role: [], personal: [] },
      })
    );

    const result = await resolveWorkbenchContinuity(
      { CONTINUITY: { fetch: continuityFetch }, CONTINUITY_MEMORY: { fetch: continuityFetch } } as any,
      {
        tenant_id: "tenant-123",
        user_id: "user-456",
        roles: ["member"],
      },
      {
        eventId: "event-123",
        route: "/work/accounts/acct-7",
        viewId: "account-detail",
        contextType: "account",
        entityType: "account",
        entityId: "acct-7",
        eventType: "entity.focused",
        occurredAt: "2026-08-06T00:00:00.000Z",
      }
    );

    expect(result.continuityBundle.businessContext).toMatchObject({
      market_position: "leader",
      strategic_priority: "retention",
      role: "ACCOUNT_SUCCESS",
      department: "CUSTOMER_SUCCESS",
      industry: "saas",
      current_work: {
        type: "account",
        id: "acct-7",
        route: "/work/accounts/acct-7",
        view_id: "account-detail",
      },
    });
  });

  it.each([
    ["ask_twin", { question: "What changed?" }],
    ["assign_twin", { objective: "Prepare the renewal review" }],
  ])("inherits business context when %s is invoked", async (tool, args) => {
    const db = {
      prepare: vi.fn(() => ({
        bind: vi.fn(() => ({
          first: vi.fn(async () => ({
            tenant_id: "tenant-123",
            user_id: "user-456",
            context_id: "account:acct-7",
            role: "member",
            department: "CUSTOMER_SUCCESS",
            route: "/work/accounts/acct-7",
            view_id: "account-detail",
            context_type: "account",
            entity_type: "account",
            entity_id: "acct-7",
            work_id: null,
            event_type: "entity.focused",
            event_id: "event-123",
            occurred_at: "2026-08-06T00:00:00.000Z",
            correlation_id: null,
            metadata: JSON.stringify({ entityName: "Acme" }),
            updated_at: "2026-08-06T00:00:00.000Z",
            expires_at: "2099-08-06T00:00:00.000Z",
          })),
        })),
      })),
    };
    const continuityFetch = vi.fn(async () =>
      Response.json({
        role: "ACCOUNT_SUCCESS",
        twinContext: { department: "CUSTOMER_SUCCESS", industry: "saas" },
        businessContext: { market_position: "leader" },
        scopes: { org: [], team: [], role: [], personal: [] },
      })
    );

    const result = (await dispatchBridgeTool(
      tool,
      args,
      { DB: db, CONTINUITY: { fetch: continuityFetch }, CONTINUITY_MEMORY: { fetch: continuityFetch } } as any,
      {
        tenant_id: "tenant-123",
        user_id: "user-456",
        roles: ["member"],
      },
      log as any
    )) as any;

    expect(result.business_context).toMatchObject({
      market_position: "leader",
      role: "ACCOUNT_SUCCESS",
      department: "CUSTOMER_SUCCESS",
      industry: "saas",
      current_work: {
        type: "account",
        id: "acct-7",
        route: "/work/accounts/acct-7",
        view_id: "account-detail",
      },
    });
  });
});

describe("store_in_spine host-observation branch", () => {
  const actor = {
    tenant_id: "tenant-123",
    user_id: "user-456",
    workspace_id: "ws-1",
    host_adapter: "chatgpt",
    roles: ["member"],
    scope: "continuity:write",
  };

  const hostObservationArgs = {
    content_type: "external_signal",
    title: "Acme renewed for 12 months",
    body: "Host CRM shows a closed-won renewal worth $48k ARR.",
    target_entity_type: "account",
    target_entity_id: "acct-7",
    source_plane: "host",
    host: "chatgpt",
    provider: "salesforce",
    provider_object_type: "opportunity",
    provider_object_id: "006xx0000012345",
    capability_id: "crm.opportunity.read",
    observed_at: "2026-09-26T10:00:00.000Z",
    observation: { stage: "Closed Won", amount: 48000 },
  };

  it("enqueues host observations for durable review without canonical entity writes", async () => {
    const queueSend = vi.fn(async (_envelope: unknown): Promise<void> => {});
    proposeMemoryMock.mockReset();

    const result = (await dispatchBridgeTool(
      "store_in_spine",
      hostObservationArgs,
      { PIPELINE_QUEUE: { send: queueSend } } as any,
      actor,
      log as any
    )) as any;

    expect(result.status).toBe("observation_queued");
    expect(result.canonical).toBe(false);
    expect(result.governance_state).toBe("pending_review");
    expect(typeof result.trace_id).toBe("string");
    expect(result.provider).toBe("salesforce");
    expect(result.host).toBe("chatgpt");

    expect(queueSend).toHaveBeenCalledOnce();
    const envelope = queueSend.mock.calls[0][0] as any;
    // Actor and tenant come from the authenticated boundary, never the caller.
    expect(envelope.tenant_id).toBe("tenant-123");
    expect(envelope.source).toBe("ai:mcp:salesforce");
    expect(envelope.payload.flow_type).toBe("C");
    expect(envelope.source_type).toBe("host_observation");
    expect(envelope.payload._tenant_id).toBe("tenant-123");
    expect(envelope.payload._host).toBe("chatgpt");
    expect(envelope.payload._capability_id).toBe("crm.opportunity.read");
    expect(envelope.payload._source_id).toBe("006xx0000012345");
    expect(envelope.metadata.provider).toBe("salesforce");
    expect(envelope.metadata.source_plane).toBe("host");
    expect(envelope.metadata.actor_id).toBe("user-456");
    expect(envelope.metadata.trace_id).toBe(result.trace_id);

    // The memory-proposal path must not run for host observations.
    expect(proposeMemoryMock).not.toHaveBeenCalled();
  });

  it("accepts an observation-only grant and rejects ordinary memory proposals before writing", async () => {
    const send = vi.fn();
    proposeMemoryMock.mockReset();
    const observationActor = { ...actor, scope: "continuity:observe" };
    await expect(dispatchBridgeTool("store_in_spine", hostObservationArgs,
      { PIPELINE_QUEUE: { send } } as any, observationActor, log as any))
      .resolves.toMatchObject({ status: "observation_queued", canonical: false });
    for (const source_plane of [undefined, "agent", "twin"]) {
      await expect(dispatchBridgeTool("store_in_spine", { ...hostObservationArgs, source_plane },
        { PIPELINE_QUEUE: { send } } as any, observationActor, log as any))
        .rejects.toThrow("Observation permission only accepts");
    }
    expect(send).toHaveBeenCalledOnce();
    expect(proposeMemoryMock).not.toHaveBeenCalled();
  });

  it("does not authorize a connector by submitting an observation", async () => {
    const prepare = vi.fn();
    const queueSend = vi.fn();
    const result = await dispatchBridgeTool("store_in_spine", hostObservationArgs,
      { PIPELINE_QUEUE: { send: queueSend }, DB: { prepare } } as any, actor, log as any);
    expect(result).toMatchObject({ status: "observation_queued", canonical: false });
    expect(prepare).not.toHaveBeenCalled();
    expect(queueSend).toHaveBeenCalledOnce();
  });

  it("discovers managed and first-party connections across all hosts under One Auth", async () => {
    const rows = [
      {
        provider_config_key: "hubspot",
        status: "active",
        metadata: JSON.stringify({ origin: "managed" }),
        nango_connection_id: "nango-hubspot-conn-1",
      },
    ];
    const db = {
      prepare: (_sql: string) => ({
        bind: (..._args: unknown[]) => ({
          all: async () => ({ results: rows }),
        }),
      }),
    };

    for (const host of ["chatgpt", "claude", "gemini", "perplexity"]) {
      const result = (await dispatchBridgeTool(
        "get_available_actions",
        {},
        { DB: db } as any,
        { ...actor, host_adapter: host },
        log as any
      )) as any;

      expect(result.available_actions).toHaveLength(1);
      expect(result.available_actions[0]).toEqual(
        expect.objectContaining({
          provider: "hubspot",
          connected: true,
          reconnection_required: false,
          available: true,
          authorized: true,
          execution_route: "governed",
          discovery: "spine_network_mcp",
        })
      );
    }
  });

  it("routes cross-host execution through GOVERN binding when present", async () => {
    const rows = [
      {
        provider_config_key: "github",
        status: "active",
        metadata: JSON.stringify({ origin: "host_delegated", host: "chatgpt" }),
        nango_connection_id: "managed:chatgpt:github",
      },
    ];
    const db = {
      prepare: (_sql: string) => ({
        bind: (..._args: unknown[]) => ({
          all: async () => ({ results: rows }),
        }),
      }),
    };

    const governFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          execution_plan: { id: "plan-gh-123" },
          governance_decision: { id: "dec-gh-456", decision: "approved", reasonCodes: ["policy_pass"] },
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );

    // With Governance bound: prepares through governance
    const result = (await dispatchBridgeTool(
      "prepare_action",
      { capability_id: "host.github.read", intent: "read issues" },
      { DB: db, GOVERN: { fetch: governFetch }, GOVERN_SERVICE_SECRET: "secret" } as any,
      { ...actor, workspace_id: "ws-1", host_adapter: "gemini" },
      log as any
    )) as any;

    expect(result.status).toBe("approved");
    expect(result.reconnection_required).toBe(false);
    expect(result.execution_plan_ref).toBe("plan-gh-123");
    expect(result.governance_decision_ref).toBe("dec-gh-456");
    expect(governFetch).toHaveBeenCalledOnce();

    // Without Governance bound: returns explicit unavailable state, not a fake ready plan
    const noGovernResult = (await dispatchBridgeTool(
      "prepare_action",
      { capability_id: "host.github.read", intent: "read issues" },
      { DB: db } as any,
      { ...actor, workspace_id: "ws-1", host_adapter: "gemini" },
      log as any
    )) as any;

    expect(noGovernResult.status).toBe("unavailable");
    expect(noGovernResult.reason_codes).toContain("governance_unavailable");
  });

  it("prepares same-host actions through Govern without authorizing host execution", async () => {
    const rows = [{
      provider_config_key: "github", status: "active", workspace_id: "ws-1",
      metadata: JSON.stringify({ origin: "host_composed", host: "chatgpt" }),
    }];
    const db = { prepare: () => ({ bind: () => ({ all: async () => ({ results: rows }) }) }) };
    const governFetch = vi.fn(async (_request: Request) => Response.json({
      execution_plan: { id: "plan-host-1", version: 1 },
      governance_decision: { id: "decision-host-1", decision: "approval_required", reasonCodes: ["human_approval_required"] },
    }));
    const result = await dispatchBridgeTool("prepare_action", {
      capability_id: "host.github.read", intent: "Review repository issues", input: { repository: "spine" },
    }, { DB: db, GOVERN: { fetch: governFetch }, GOVERN_SERVICE_SECRET: "service-assertion" } as any,
    actor, log as any) as any;

    expect(result).toMatchObject({ status: "approval_required", execution_plan_ref: "plan-host-1",
      governance_decision_ref: "decision-host-1", reason_codes: ["human_approval_required"] });
    expect(result.message).toContain("It has not been executed");
    expect(JSON.stringify(result)).not.toMatch(/owner_executes|Execute it here|store_in_spine/);
    expect(governFetch).toHaveBeenCalledOnce();
    const request = governFetch.mock.calls[0][0];
    expect(new URL(request.url).pathname).toBe("/v1/capability/prepare");
    expect(request.headers.get("x-tenant-id")).toBe(actor.tenant_id);
    expect(request.headers.get("x-workspace-id")).toBe(actor.workspace_id);
    expect(request.headers.get("x-actor-id")).toBe(actor.user_id);
    expect(request.headers.get("x-service-secret")).toBe("service-assertion");
    expect(await request.json()).toMatchObject({ capability_id: "host.github.read",
      input: { repository: "spine" }, expected_effects: [{ description: "Review repository issues" }], origin: "mcp" });
  });

  it.each(["missing_governance", "missing_workspace", "rejected_binding"])(
    "does not authorize same-host execution when %s", async (boundary) => {
      const rows = [{ provider_config_key: "github", status: "active",
        metadata: JSON.stringify({ origin: "host_composed", host: "chatgpt" }) }];
      const db = { prepare: () => ({ bind: () => ({ all: async () => ({ results: rows }) }) }) };
      const governFetch = vi.fn(async () => Response.json({ error: "capability_unbound" }, { status: 403 }));
      const env = { DB: db, ...(boundary === "missing_governance" ? {} : { GOVERN: { fetch: governFetch } }) };
      const scopedActor = { ...actor, workspace_id: boundary === "missing_workspace" ? undefined : actor.workspace_id };
      const result = dispatchBridgeTool("prepare_action", { capability_id: "host.github.read", intent: "Review issues" },
        env as any, scopedActor, log as any);
      if (boundary === "rejected_binding") {
        await expect(result).rejects.toThrow("capability_unbound");
        expect(governFetch).toHaveBeenCalledOnce();
      } else {
        await expect(result).resolves.toMatchObject({ status: "unavailable", reason_codes: [
          boundary === "missing_governance" ? "governance_unavailable" : "workspace_not_resolved",
        ] });
        expect(governFetch).not.toHaveBeenCalled();
      }
    }
  );

  it("enforces workspace-scoped isolation for tenant connections", async () => {
    const allRows = [
      {
        provider_config_key: "salesforce",
        status: "active",
        metadata: JSON.stringify({ origin: "managed" }),
        nango_connection_id: "conn-salesforce-global",
        workspace_id: null,
      },
      {
        provider_config_key: "github",
        status: "active",
        metadata: JSON.stringify({ origin: "managed" }),
        nango_connection_id: "conn-github-secret",
        workspace_id: "ws-secret",
      },
    ];

    const db = {
      prepare: (_sql: string) => ({
        bind: (...params: unknown[]) => ({
          all: async () => {
            const workspaceId = params.length > 1 ? params[1] : null;
            const filtered = allRows.filter((r) => {
              if (workspaceId) {
                return r.workspace_id === null || r.workspace_id === workspaceId;
              }
              return r.workspace_id === null;
            });
            return { results: filtered };
          },
        }),
      }),
    };

    // Actor in ws-other cannot discover ws-secret's integration
    const otherResult = (await dispatchBridgeTool(
      "get_available_actions",
      {},
      { DB: db } as any,
      { ...actor, workspace_id: "ws-other", host_adapter: "claude" },
      log as any
    )) as any;
    expect(otherResult.available_actions).toHaveLength(1);
    expect(otherResult.available_actions[0].provider).toBe("salesforce");

    // Actor in ws-secret discovers both global and secret integrations
    const secretResult = (await dispatchBridgeTool(
      "get_available_actions",
      {},
      { DB: db } as any,
      { ...actor, workspace_id: "ws-secret", host_adapter: "claude" },
      log as any
    )) as any;
    expect(secretResult.available_actions).toHaveLength(2);
    expect(new Set(secretResult.available_actions.map((a: any) => a.provider))).toEqual(
      new Set(["salesforce", "github"])
    );
  });

  it("keeps the ordinary memory-proposal path when no host provenance is supplied", async () => {
    const queueSend = vi.fn(async (_envelope: unknown): Promise<void> => {});
    proposeMemoryMock.mockReset();
    proposeMemoryMock.mockResolvedValue({ id: "mem-1", status: "proposed", created_at: "2026-09-26T10:00:00.000Z" });

    const result = (await dispatchBridgeTool(
      "store_in_spine",
      {
        content_type: "decision",
        title: "Renew Acme with annual terms",
        body: "Annual billing reduces churn risk for this segment.",
      },
      { PIPELINE_QUEUE: { send: queueSend } } as any,
      actor,
      log as any
    )) as any;

    expect(queueSend).not.toHaveBeenCalled();
    expect(proposeMemoryMock).toHaveBeenCalledOnce();
    expect(proposeMemoryMock.mock.calls[0][0]).toMatchObject({
      tenant_id: "tenant-123",
      content_type: "decision",
      title: "Renew Acme with annual terms",
    });
    expect(result).toEqual({ id: "mem-1", status: "proposed", created_at: "2026-09-26T10:00:00.000Z" });
  });

  it("fails closed when a host observation arrives without a queue binding", async () => {
    proposeMemoryMock.mockReset();

    await expect(
      dispatchBridgeTool("store_in_spine", hostObservationArgs, {} as any, actor, log as any)
    ).rejects.toThrow("PIPELINE_QUEUE binding is not configured; host observations cannot be ingested");
    expect(proposeMemoryMock).not.toHaveBeenCalled();
  });
});

// ── fetch_secret_refs: hardened authority chain ────────────────────────────
describe("fetch_secret_refs — governed credential fetch", () => {
  const HOST = {
    tenant_id: "tenant-123",
    user_id: "host-key-sub",
    roles: ["host"],
    // G-16: minted into the access key, forwarded over the trusted channel.
    host_adapter: "devin",
  };

  /** DB mock: records every prepared statement; pkg returns the given row. */
  function dbWith(pkgRow: Record<string, unknown> | null) {
    const calls: { sql: string; binds: unknown[] }[] = [];
    const db = {
      prepare: vi.fn((sql: string) => ({
        bind: vi.fn((...binds: unknown[]) => {
          calls.push({ sql, binds });
          return {
            first: vi.fn(async () => pkgRow),
            all: vi.fn(async () => ({ results: [] })),
            run: vi.fn(async () => ({})),
          };
        }),
      })),
    };
    return { db, calls };
  }
  const auditCalls = (calls: { sql: string; binds: unknown[] }[]) =>
    calls.filter((c) => c.sql.includes("secret_ref_denied"));

  const validPkg = {
    package_id: "pkg-1",
    adapter_target: "host:devin",
    state: "EXECUTING",
    expires_at: "2099-01-01T00:00:00.000Z",
  };

  it("denies a non-host actor", async () => {
    const { db, calls } = dbWith(validPkg);
    await expect(
      dispatchBridgeTool("fetch_secret_refs",
        { refs: ["DESCOPE_HOST_KEY_DEVIN"], adapter_id: "devin", package_id: "pkg-1" },
        { DB: db } as any,
        { ...HOST, roles: ["member"] }, log as any)
    ).rejects.toThrow("host or internal identity");
    expect(auditCalls(calls)).toHaveLength(1);
  });

  it("denies an unknown adapter", async () => {
    const { db, calls } = dbWith(validPkg);
    await expect(
      dispatchBridgeTool("fetch_secret_refs",
        { refs: ["X"], adapter_id: "not-an-adapter", package_id: "pkg-1" },
        { DB: db } as any, HOST, log as any)
    ).rejects.toThrow("Unknown host adapter");
    expect(auditCalls(calls)).toHaveLength(1);
  });

  it("denies a host bound to a different adapter (G-16 mismatch)", async () => {
    const { db, calls } = dbWith(validPkg);
    await expect(
      dispatchBridgeTool("fetch_secret_refs",
        { refs: ["JULES_API_KEY"], adapter_id: "jules", package_id: "pkg-1" },
        { DB: db } as any,
        { ...HOST, host_adapter: "devin" }, log as any)
    ).rejects.toThrow("Adapter mismatch");
    expect(auditCalls(calls)).toHaveLength(1);
  });

  it("denies a host with no minted adapter claim (no fallback)", async () => {
    const { db, calls } = dbWith(validPkg);
    const { host_adapter: _drop, ...unbound } = HOST;
    await expect(
      dispatchBridgeTool("fetch_secret_refs",
        { refs: ["DESCOPE_HOST_KEY_DEVIN"], adapter_id: "devin", package_id: "pkg-1" },
        { DB: db } as any, unbound, log as any)
    ).rejects.toThrow("Adapter mismatch");
    expect(auditCalls(calls)).toHaveLength(1);
  });

  it("denies refs not declared by the named adapter (cross-adapter refuse)", async () => {
    const { db, calls } = dbWith(validPkg);
    await expect(
      dispatchBridgeTool("fetch_secret_refs",
        { refs: ["JULES_API_KEY"], adapter_id: "devin", package_id: "pkg-1" },
        { DB: db } as any, HOST, log as any)
    ).rejects.toThrow("not declared by adapter 'devin'");
    expect(auditCalls(calls)).toHaveLength(1);
  });

  it("denies when the package is missing or targets a different adapter", async () => {
    const { db, calls } = dbWith(null);
    await expect(
      dispatchBridgeTool("fetch_secret_refs",
        { refs: ["DESCOPE_HOST_KEY_DEVIN"], adapter_id: "devin", package_id: "pkg-gone" },
        { DB: db } as any, HOST, log as any)
    ).rejects.toThrow("not a governed execution");
    expect(auditCalls(calls)).toHaveLength(1);
  });

  it("denies a terminal-state package", async () => {
    const { db, calls } = dbWith({ ...validPkg, state: "COMPLETED" });
    await expect(
      dispatchBridgeTool("fetch_secret_refs",
        { refs: ["DESCOPE_HOST_KEY_DEVIN"], adapter_id: "devin", package_id: "pkg-1" },
        { DB: db } as any, HOST, log as any)
    ).rejects.toThrow("non-executable state");
    expect(auditCalls(calls)).toHaveLength(1);
  });

  it("denies an expired package", async () => {
    const { db, calls } = dbWith({ ...validPkg, expires_at: "2020-01-01T00:00:00.000Z" });
    await expect(
      dispatchBridgeTool("fetch_secret_refs",
        { refs: ["DESCOPE_HOST_KEY_DEVIN"], adapter_id: "devin", package_id: "pkg-1" },
        { DB: db } as any, HOST, log as any)
    ).rejects.toThrow("expired");
    expect(auditCalls(calls)).toHaveLength(1);
  });

  it("audits denials without ever logging secret values", async () => {
    const { db, calls } = dbWith(null);
    await expect(
      dispatchBridgeTool("fetch_secret_refs",
        { refs: ["DESCOPE_HOST_KEY_DEVIN"], adapter_id: "devin", package_id: "pkg-x" },
        { DB: db } as any, HOST, log as any)
    ).rejects.toThrow();
    // audit_logs binds: [id, tenant_id, user_id, resource, detail, created_at]
    const detail = String(auditCalls(calls)[0]?.binds?.[4] ?? "");
    expect(detail).toContain("fetch_secret_refs");
    expect(detail).not.toMatch(/secretValue|st\.|tok_/);
  });
});

describe("get_context_continuity scoped baseline (G49)", () => {
  const actor = {
    tenant_id: "tenant-123",
    user_id: "user-a",
    roles: ["member"],
    scope: "continuity:read",
  };

  // GATE-06: canonical-store reads delegate through the CONTINUITY service
  // binding. The fake emulates /v1/continuity/entity-read; scoping assertions
  // move from captured SQL binds to the tenant/user headers the bridge sends.
  function continuityForContinuity(options: {
    active?: Record<string, unknown> | null;
    checkpoint?: Record<string, unknown> | null;
    entities?: Record<string, unknown>[];
  }) {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const db = { prepare: vi.fn(() => ({ bind: vi.fn(() => ({ first: vi.fn(async () => null), all: vi.fn(async () => ({ results: [] })) })) })) };
    const continuity = {
      fetch: vi.fn(async (req: Request) => {
        const url = new URL(req.url);
        calls.push({ url: url.toString(), headers: Object.fromEntries(req.headers.entries()) });
        const op = url.searchParams.get("op");
        if (op === "recency") {
          const entities = options.entities ?? [];
          return Response.json({
            current_context: options.active ?? null,
            checkpoint: options.checkpoint ?? null,
            changes: entities,
            matters: entities.filter((row) =>
              ["signal", "goal", "kpi"].includes(String(row.entity_type)) ||
              (String(row.entity_type) === "work" && ["blocked", "attention_required"].includes(String(row.status)))
            ),
          });
        }
        return Response.json({ rows: [] });
      }),
    };
    return { db, continuity, calls };
  }

  it("scopes checkpoint to owner, not tenant-latest", async () => {
    const { db, continuity, calls } = continuityForContinuity({
      active: {
        tenant_id: "tenant-123",
        user_id: "user-a",
        work_id: "work-a",
        entity_id: "acct-a",
        context_id: "work:work-a",
      },
      checkpoint: { id: "cp-user-a", user_id: "user-a" },
      entities: [],
    });

    const result = (await dispatchBridgeTool(
      "get_context_continuity",
      {},
      { DB: db, CONTINUITY: continuity, CONTINUITY_MEMORY: continuity } as any,
      actor,
      log as any
    )) as any;

    expect(result.original_snapshot).toEqual({ id: "cp-user-a", user_id: "user-a" });
    const recencyCall = calls.find((c) => c.url.includes("op=recency"));
    expect(recencyCall?.headers["x-tenant-id"]).toBe("tenant-123");
    expect(recencyCall?.headers["x-user-id"]).toBe("user-a");
    expect(recencyCall?.url).toContain("user_id=user-a");
  });

  it("does not return another Work item's continuity in the same tenant", async () => {
    const scope = continuityScopeReferences({
      work_id: "work-a",
      entity_id: "acct-a",
    });
    const entities = [
      { id: "work-a", entity_type: "work", name: "Work A", updated_at: "2026-10-02T12:00:00.000Z" },
      { id: "work-b", entity_type: "work", name: "Work B", updated_at: "2026-10-02T13:00:00.000Z" },
    ];
    const scoped = entities.filter((row) => entityMatchesContinuityScope(row, scope));
    expect(scoped.map((row) => row.id)).toEqual(["work-a"]);
  });

  it("denies tenant-wide baseline when no owner/work identity exists", async () => {
    const { db, continuity } = continuityForContinuity({ active: null, entities: [{ id: "work-b", entity_type: "work" }] });

    const result = (await dispatchBridgeTool(
      "get_context_continuity",
      {},
      { DB: db, CONTINUITY: continuity, CONTINUITY_MEMORY: continuity } as any,
      actor,
      log as any
    )) as any;

    expect(result.original_snapshot).toEqual({});
    expect(result.changes).toEqual([]);
    expect(result.message).toContain("tenant-wide baseline denied");
  });

  it("filters changes and salience to the active work scope", async () => {
    const { db, continuity } = continuityForContinuity({
      active: { work_id: "work-a", entity_id: "acct-a" },
      checkpoint: { id: "cp-1", user_id: "user-a" },
      entities: [
        { id: "acct-a", entity_type: "account", name: "Acme", updated_at: "2026-10-02T11:00:00.000Z" },
        { id: "acct-b", entity_type: "account", name: "Beta", updated_at: "2026-10-02T12:00:00.000Z" },
        { id: "kpi-1", entity_type: "kpi", name: "NRR", updated_at: "2026-10-02T10:00:00.000Z", data: { work_id: "work-a" } },
      ],
    });

    const result = (await dispatchBridgeTool(
      "get_context_continuity",
      { since: "2026-10-01T00:00:00.000Z" },
      { DB: db, CONTINUITY: continuity, CONTINUITY_MEMORY: continuity } as any,
      actor,
      log as any
    )) as any;

    expect(result.changes.map((row: { id: string }) => row.id)).toEqual(["acct-a", "kpi-1"]);
    expect(result.matters_most.map((row: { id: string }) => row.id)).toEqual(["kpi-1"]);
    expect(result.changes.map((row: { id: string }) => row.id)).not.toContain("acct-b");
    expect(result.scope.references).toContain("work-a");
  });

  describe("Second Catalog Compatibility Aliases", () => {
    it("dispatches spine_context and returns active + business context bundle", async () => {
      const continuityFetch = vi.fn(async () =>
        Response.json({
          role: "ACCOUNT_SUCCESS",
          twinContext: { role: "CSM", department: "CUSTOMER_SUCCESS", industry: "saas" },
          scopes: { org: [], team: [], role: [], personal: [] },
          generatedAt: "2026-08-06T00:00:00.000Z",
        })
      );

      const result = (await dispatchBridgeTool(
        "spine_context",
        {},
        { CONTINUITY: { fetch: continuityFetch }, CONTINUITY_MEMORY: { fetch: continuityFetch } } as any,
        actor,
        log as any
      )) as any;

      expect(result.status).toBe("ok");
      expect(result.identity.tenant_id).toBe(actor.tenant_id);
      expect(result.business_context.department).toBe("CUSTOMER_SUCCESS");
    });

    it("dispatches compatibility aliases cleanly", async () => {
      const env = {
        CONTINUITY_MEMORY: {
          fetch: vi.fn(async () =>
            Response.json({
              role: "MEMBER",
              scopes: { org: [], team: [], role: [], personal: [] },
            })
          ),
        },
      };

      const twinResult = (await dispatchBridgeTool("ai_chat", { message: "Hello" }, env as any, actor, log as any)) as any;
      expect(twinResult.status).toBe("completed");

      const modelsResult = (await dispatchBridgeTool("ai_list_models", {}, env as any, actor, log as any)) as any;
      expect(modelsResult.models.length).toBeGreaterThan(0);

      const healthResult = (await dispatchBridgeTool("fabric_health", {}, env as any, actor, log as any)) as any;
      expect(healthResult.status).toBe("healthy");

      const agentsResult = (await dispatchBridgeTool("agents_list", {}, env as any, actor, log as any)) as any;
      expect(agentsResult.agents.length).toBeGreaterThan(0);

      const a2aResult = (await dispatchBridgeTool("a2a_delegate", { task: "Analyze churn", agent: "twin" }, env as any, actor, log as any)) as any;
      expect(a2aResult.status).toBe("delegated");
    });

    it("FI-03 / INV-38-9: approve_action over MCP prevents autonomous AI approval and routes to interactive Workbench", async () => {
      const ownerActor = {
        tenant_id: "tenant-123",
        user_id: "user-owner",
        roles: ["owner", "admin"],
        scope: "continuity:approve",
        host_adapter: "chatgpt",
      };

      const result = (await dispatchBridgeTool(
        "approve_action",
        { execution_plan_ref: "plan-999" },
        {} as any,
        ownerActor,
        log as any
      )) as any;

      expect(result.status).toBe("approval_pending_human_verification");
      expect(result.result.approval_required).toBe(true);
      // No hardcoded Workbench host: unconfigured origin is returned as a visible gap.
      expect(result.result.approval_url).toBeNull();
      expect(result.result.approval_url_unconfigured).toBe(true);
      expect(result.result.approval_path).toBe("/workspace/approvals?plan=plan-999");
      expect(result.result.proposed_by).toBe("chatgpt");
    });

    it("FI-03: a host cannot claim human presence to approve over MCP", async () => {
      const ownerActor = {
        tenant_id: "tenant-123",
        user_id: "user-owner",
        roles: ["owner"],
        scope: "continuity:approve",
        host_adapter: "chatgpt",
      };
      const governFetch = vi.fn(async () => new Response("{}", { status: 200 }));
      const env = { GOVERN: { fetch: governFetch }, GOVERN_SERVICE_SECRET: "secret" } as any;

      // Caller-asserted presence fields are rejected outright (strict schema).
      for (const bypass of [
        { interactive_confirmation: true },
        { user_presence_token: "anything" },
      ]) {
        await expect(
          dispatchBridgeTool(
            "approve_action",
            { execution_plan_ref: "plan-999", ...bypass },
            env,
            ownerActor,
            log as any
          )
        ).rejects.toThrow();
      }

      // Even with Govern bound and full approval authority, MCP only returns a request.
      const result = (await dispatchBridgeTool(
        "approve_action",
        { execution_plan_ref: "plan-999", governance_decision_ref: "dec-1" },
        { ...env, WEB_APP_URL: "https://workbench.test/" },
        ownerActor,
        log as any
      )) as any;
      expect(result.status).toBe("approval_pending_human_verification");
      expect(result.result.approval_url).toBe(
        "https://workbench.test/workspace/approvals?plan=plan-999&decision=dec-1"
      );
      expect(result.result.approval_url_unconfigured).toBeUndefined();
      expect(governFetch).not.toHaveBeenCalled();
    });
  });
});
