import { describe, expect, it, vi } from "vitest";
import { createPlatformClient, type TwinProposal } from "../index";

const GATEWAY = "https://gateway.spineworkspace.com";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function clientWith(fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>) {
  return createPlatformClient({ baseUrl: GATEWAY, getRequestContext: () => ({ accessToken: "session-token", expectedWorkspaceId: "workspace-a" }), fetch });
}

function sentBody(fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>, call = 0) {
  const body = fetch.mock.calls[call]?.[1]?.body;
  return typeof body === "string" ? JSON.parse(body) : undefined;
}

const executableProposal: TwinProposal = {
  proposal_id: "prop_1",
  work: { id: "work-1", title: "Renewal review" },
  executable: true,
  intent: "Verify Acme against its assembled evidence",
  action: { kind: "work.context.verify", target: "Acme", params: {}, capabilities: ["crm.account.read"] },
  capabilities: ["crm.account.read"],
  resolved_routes: [{ capabilityId: "crm.account.read", provider: "hubspot", adapter: "managed" }],
  governance: { approval: "auto_read", note: "Read-class." },
  evidence_basis: [],
  rationale: "",
  prepare_body: {
    capabilities: ["crm.account.read"],
    action: { kind: "work.context.verify", target: "Acme", params: {} },
    work: { id: "work-1" },
  },
};

describe("governed Workbench modules", () => {
  it("registers an MCP endpoint using only the Gateway's accepted fields", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(jsonResponse({}, 201));
    // Historical callers may still carry an extra transport field at runtime.
    const server = { name: "Tools", url: "https://tools.fixture/mcp", transport: "sse" };
    await clientWith(fetch).integrations.registerMcpServer(server);
    expect(fetch.mock.calls[0]?.[0]).toBe(`${GATEWAY}/api/v1/integrations/mcp/servers`);
    expect(fetch.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get("authorization")).toBe("Bearer session-token");
    expect(sentBody(fetch)).toEqual({ name: "Tools", url: "https://tools.fixture/mcp" });
  });

  it("requires an MCP endpoint URL before making a request", () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = clientWith(fetch);
    // @ts-expect-error The endpoint URL is required by the public SDK contract.
    expect(() => client.integrations.registerMcpServer({ name: "Tools" })).toThrow("url is required.");
    expect(() => client.integrations.registerMcpServer({ name: "Tools", url: " " })).toThrow("url is required.");
    expect(fetch).not.toHaveBeenCalled();
  });

  it("calls only Gateway routes and never sends tenant or user identity", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => jsonResponse({}));
    const client = clientWith(fetch);

    await client.session.me();
    await client.session.actor();
    await client.work.list({ scope: "mine", limit: 20 });
    await client.twin.ask({ query: "What changed?", focus: { entityType: "account", entityId: "acc_1" } });
    await client.twin.plan({ objective: "Prepare renewal" });
    await client.twin.propose(" work-1 ");
    await client.connectors.catalog();
    await client.connectors.syncStatus("hub spot");
    await client.mcp.pool();
    await client.continuity.status();

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${GATEWAY}/api/v1/auth/me`,
      `${GATEWAY}/api/v1/workbench/actor`,
      `${GATEWAY}/api/v1/work?scope=mine&limit=20`,
      `${GATEWAY}/api/v1/cognitive/twin/ask`,
      `${GATEWAY}/api/v1/cognitive/twin/assign`,
      `${GATEWAY}/api/v1/twin/propose`,
      `${GATEWAY}/api/v1/connectors/catalog`,
      `${GATEWAY}/api/v1/connectors/hub%20spot/sync-status`,
      `${GATEWAY}/api/v1/workbench/mcp-pool`,
      `${GATEWAY}/api/v1/continuity`,
    ]);

    for (const [, init] of fetch.mock.calls) {
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer session-token");
      expect(headers.get("x-tenant-id")).toBeNull();
      const body = typeof init?.body === "string" ? init.body : "";
      expect(body).not.toMatch(/tenant_?id|userId|user_id/i);
    }

    expect(sentBody(fetch, 3)).toEqual({
      query: "What changed?",
      entity: "account",
      entity_id: "acc_1",
      context: { focus: { entityType: "account", entityId: "acc_1" } },
    });
    expect(sentBody(fetch, 5)).toEqual({ work_id: "work-1" });
  });

  it("maps work creation fields to the Gateway contract", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(jsonResponse({ id: "work-2" }, 201));
    await clientWith(fetch).work.create({ title: "Kickoff", dueDate: "2026-12-01", ownerId: "usr_2" });

    expect(fetch.mock.calls[0]?.[1]?.method).toBe("POST");
    expect(sentBody(fetch)).toEqual({ title: "Kickoff", due_date: "2026-12-01", owner_id: "usr_2" });
  });

  it("prepares only the exact body of an executable proposal", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse({ package_id: "pkg_1", state: "APPROVED", approval_mode: "auto_read" }, 201)
    );
    await clientWith(fetch).execution.prepare(executableProposal);

    expect(fetch.mock.calls[0]?.[0]).toBe(`${GATEWAY}/api/v1/handoff/prepare`);
    expect(sentBody(fetch)).toEqual(executableProposal.prepare_body);
  });

  it("refuses a non-executable proposal without calling the Gateway", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const proposal: TwinProposal = {
      ...executableProposal,
      executable: false,
      non_executable_reason: "no_bound_capability",
      governance: { approval: "not_executable", note: "No capability is bound." },
      prepare_body: null,
    };

    await expect(clientWith(fetch).execution.prepare(proposal)).rejects.toMatchObject({
      name: "ApiError",
      status: 409,
      code: "no_bound_capability",
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("records explicit approve and reject decisions", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () =>
      jsonResponse({ package_id: "pkg_1", state: "APPROVED", from_state: "PROPOSED" })
    );
    const client = clientWith(fetch);
    await client.execution.approve("pkg_1");
    await client.execution.reject("pkg_1", "Wrong account");
    await client.execution.state("pkg_1");

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      `${GATEWAY}/api/v1/handoff/pkg_1/approve`,
      `${GATEWAY}/api/v1/handoff/pkg_1/approve`,
      `${GATEWAY}/api/v1/handoff/pkg_1/state`,
    ]);
    expect(sentBody(fetch, 0)).toEqual({ decision: "approved" });
    expect(sentBody(fetch, 1)).toEqual({ decision: "rejected", reason: "Wrong account" });
  });

  it("surfaces Gateway errors with status and code", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      jsonResponse({ error: "WORK_WRITE_FORBIDDEN" }, 403)
    );
    await expect(clientWith(fetch).work.create({ title: "x" })).rejects.toMatchObject({
      status: 403,
      code: "WORK_WRITE_FORBIDDEN",
    });
  });

  it("rejects empty identifiers before calling the Gateway", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    const client = clientWith(fetch);
    expect(() => client.twin.propose("  ")).toThrow("workId is required.");
    expect(() => client.execution.state("")).toThrow("packageId is required.");
    expect(fetch).not.toHaveBeenCalled();
  });
});

it("supports idempotent read-only planning and independent readback without caller authority", async () => {
  const fetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () => jsonResponse({}));
  const client = clientWith(fetch), planId = `tpl_${"a".repeat(64)}`;
  await client.twin.plan({ objective: "Review evidence", requestKey: "one-request", focus: { entityId: "account-a" } });
  await client.twin.getPlan(planId); await client.twin.signals();
  expect(sentBody(fetch)).toEqual({ objective: "Review evidence", request_key: "one-request", context: { focus: { entityId: "account-a" } } });
  expect(fetch.mock.calls[1][0]).toBe(`${GATEWAY}/api/v1/cognitive/twin/plans/${planId}`); expect(fetch.mock.calls[1][1]?.method).toBe("GET");
  expect(fetch.mock.calls[2][0]).toBe(`${GATEWAY}/api/v1/cognitive/twin/signals`);
});
