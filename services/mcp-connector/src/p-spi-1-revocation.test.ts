import { describe, expect, it, vi } from "vitest";

import { dispatchBridgeTool } from "./continuity-bridge";
import { TenantMcpPool } from "../../mcp-pool/src/tenant-mcp-pool";

const log = {
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  debug: vi.fn(),
};

describe("P-SPI-1 cross-host get_entity_detail + TenantMcpPool revocation", () => {
  it("serves two already-connected hosts via get_entity_detail and fails closed for both immediately after TenantMcpPool revokes the binding", async () => {
    const devPool = new TenantMcpPool(undefined, undefined, "dev-tenant-001");
    const czPool = new TenantMcpPool(undefined, undefined, "cz-tenant-001");

    // Baseline Customer Zero publication must stay untouched.
    const czPub = await czPool.publish({
      tenantId: "cz-tenant-001",
      capabilityId: "crm.account.read",
      toolId: "hubspot.account.read@1",
      providerId: "hubspot",
      adapterId: "adapter_hubspot_v1",
      connectionBindingId: "cnb_cz_hubspot_01",
      proofId: "proof_cz_001",
      sourceId: "hs_900",
      sourceRevision: "rev-cz-1",
      payloadDigest: "a".repeat(64),
      sourceVerified: true,
    });
    expect(czPub.ok).toBe(true);

    // Dev publication after ProofGate validates one scoped read.
    const devPub = await devPool.publish({
      tenantId: "dev-tenant-001",
      capabilityId: "crm.account.read",
      toolId: "composio_crm_get_account",
      providerId: "composio-crm",
      adapterId: "adapter_composio_crm_read_v1",
      connectionBindingId: "cnb_dev_composio_crm_01",
      proofId: "proof_dev_001",
      sourceId: "crm_acct_dev_42",
      sourceRevision: "rev-2026-12-19-a",
      payloadDigest: "b".repeat(64),
      sourceVerified: true,
    });
    expect(devPub.ok).toBe(true);

    // Stored proven entity in Continuity with sourceBindingId + sourceId + sourceRevision (IF-2 Option A).
    const storedEntities = new Map<string, Record<string, unknown>>([
      [
        "dev-tenant-001::ent_dev_acme_42",
        {
          id: "ent_dev_acme_42",
          tenant_id: "dev-tenant-001",
          entity_type: "account",
          name: "Acme Robotics Dev",
          status: "active",
          source_binding_id: "cnb_dev_composio_crm_01",
          data: JSON.stringify({
            company_name: "Acme Robotics Dev",
            annual_recurring_revenue: 185000,
            _fabric: {
              bindingId: "cnb_dev_composio_crm_01",
              sourceId: "crm_acct_dev_42",
              sourceRevision: "rev-2026-12-19-a",
              proofId: "proof_dev_001",
            },
          }),
        },
      ],
      [
        "cz-tenant-001::ent_cz_001",
        {
          id: "ent_cz_001",
          tenant_id: "cz-tenant-001",
          entity_type: "account",
          name: "Customer Zero Baseline",
          status: "active",
          source_binding_id: "cnb_cz_hubspot_01",
          data: JSON.stringify({
            tier: "enterprise",
            _fabric: {
              bindingId: "cnb_cz_hubspot_01",
              sourceId: "hs_900",
              sourceRevision: "rev-cz-1",
              proofId: "proof_cz_001",
            },
          }),
        },
      ],
    ]);

    const continuityFetcher = {
      fetch: async (req: Request) => {
        const url = new URL(req.url);
        const tenantId = req.headers.get("x-tenant-id") ?? "";
        const entityId = url.searchParams.get("entity_id") ?? "";
        const entity = storedEntities.get(`${tenantId}::${entityId}`) ?? null;
        return Response.json({
          entity,
          links_out: [],
          links_in: [],
          relationships: [],
        });
      },
    };

    const mcpPoolFetcher = {
      fetch: async (req: Request) => {
        const url = new URL(req.url);
        const match = url.pathname.match(/^\/api\/v1\/pools\/([^/]+)\/bindings\/([^/]+)$/);
        if (!match) return Response.json({ usable: false, reason: "not_found" }, { status: 404 });
        const tenantId = decodeURIComponent(match[1]);
        const bindingId = decodeURIComponent(match[2]);
        const pool = tenantId === "dev-tenant-001" ? devPool : czPool;
        return pool.fetch(
          new Request(`http://do/binding-status/${encodeURIComponent(bindingId)}`, {
            method: "GET",
            headers: { "x-tenant-id": tenantId },
          })
        );
      },
    };

    const env = {
      ENVIRONMENT: "development",
      CONTINUITY: continuityFetcher,
      MCP_POOL: mcpPoolFetcher,
    } as any;

    const hostCursorActor = {
      tenant_id: "dev-tenant-001",
      workspace_id: "ws-dev-001",
      user_id: "user-founder",
      roles: ["owner"],
      scope: "continuity:read",
      host_adapter: "cursor",
    };
    const hostClaudeActor = {
      tenant_id: "dev-tenant-001",
      workspace_id: "ws-dev-001",
      user_id: "user-founder",
      roles: ["owner"],
      scope: "continuity:read",
      host_adapter: "claude-code",
    };

    // Both already-connected hosts read the exact same proven entity via get_entity_detail.
    const readCursor = (await dispatchBridgeTool(
      "get_entity_detail",
      { entity_id: "ent_dev_acme_42" },
      env,
      hostCursorActor,
      log as any
    )) as any;
    const readClaude = (await dispatchBridgeTool(
      "get_entity_detail",
      { entity_id: "ent_dev_acme_42" },
      env,
      hostClaudeActor,
      log as any
    )) as any;

    expect(readCursor.entity.id).toBe("ent_dev_acme_42");
    expect(readCursor.entity.name).toBe("Acme Robotics Dev");
    expect(readClaude.entity).toEqual(readCursor.entity);

    // Revoke the single binding once in TenantMcpPool.
    const revokeResp = await devPool.fetch(
      new Request("http://do/revoke", {
        method: "POST",
        headers: { "x-tenant-id": "dev-tenant-001", "content-type": "application/json" },
        body: JSON.stringify({
          tenantId: "dev-tenant-001",
          bindingId: "cnb_dev_composio_crm_01",
          actorId: "founder-001",
          reason: "P-SPI-1 revocation test",
        }),
      })
    );
    expect(revokeResp.status).toBe(200);

    // Both hosts MUST now fail closed, even though get_entity_detail is still displayed.
    const revokedCursor = (await dispatchBridgeTool(
      "get_entity_detail",
      { entity_id: "ent_dev_acme_42" },
      env,
      hostCursorActor,
      log as any
    )) as any;
    const revokedClaude = (await dispatchBridgeTool(
      "get_entity_detail",
      { entity_id: "ent_dev_acme_42" },
      env,
      hostClaudeActor,
      log as any
    )) as any;

    expect(revokedCursor.revoked).toBe(true);
    expect(revokedCursor.error).toBe("binding_revoked");
    expect(revokedCursor.entity).toEqual({});
    expect(revokedClaude.revoked).toBe(true);
    expect(revokedClaude.error).toBe("binding_revoked");
    expect(revokedClaude.entity).toEqual({});

    // Customer Zero remains completely untouched and readable.
    const czRead = (await dispatchBridgeTool(
      "get_entity_detail",
      { entity_id: "ent_cz_001" },
      env,
      {
        tenant_id: "cz-tenant-001",
        workspace_id: "ws-cz-001",
        user_id: "user-cz",
        roles: ["owner"],
        scope: "continuity:read",
        host_adapter: "cursor",
      },
      log as any
    )) as any;
    expect(czRead.entity.id).toBe("ent_cz_001");
    expect(czRead.entity.name).toBe("Customer Zero Baseline");
  });

  it("refuses credential fields when publishing to TenantMcpPool", async () => {
    const devPool = new TenantMcpPool(undefined, undefined, "dev-tenant-001");
    const badPublish = await devPool.fetch(
      new Request("http://do/publish", {
        method: "POST",
        headers: { "x-tenant-id": "dev-tenant-001", "content-type": "application/json" },
        body: JSON.stringify({
          tenantId: "dev-tenant-001",
          capabilityId: "crm.account.read",
          toolId: "composio_crm_get_account",
          providerId: "composio-crm",
          adapterId: "adapter_composio_crm_read_v1",
          connectionBindingId: "cnb_dev_composio_crm_01",
          proofId: "proof_dev_001",
          sourceId: "crm_acct_dev_42",
          sourceRevision: "rev-1",
          payloadDigest: "c".repeat(64),
          sourceVerified: true,
          access_token: "should-never-be-stored",
        }),
      })
    );
    expect(badPublish.status).toBe(400);
    const body = (await badPublish.json()) as { ok: boolean; error: string };
    expect(body.ok).toBe(false);
    expect(body.error).toContain("forbidden_credential_fields");
  });
});
