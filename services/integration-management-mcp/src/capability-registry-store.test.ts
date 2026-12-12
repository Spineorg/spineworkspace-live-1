import { canonicalSemantic } from "./canonical-registry-authority";
import { describe, expect, it } from "vitest";

import type {
  CapabilityRouteDescriptor,
  ConnectionBinding,
  SemanticCapability,
  ToolCapability,
} from "@spineworkspace/capability";
import {
  NeonCapabilityRegistryStore,
  type CapabilityToolRegistration,
  type HostEnvironmentAsset,
  type NeonSqlFunction,
} from "./capability-registry-store";

interface Call {
  text: string;
  values: unknown[];
}

function fakeSql(rowsByTable: Record<string, Record<string, unknown>[]>) {
  const calls: Call[] = [];
  const sql: NeonSqlFunction = async (strings, ...values) => {
    const text = strings.join("?");
    calls.push({ text, values });
    if (/FROM platform\.semantic_capabilities/.test(text)) {
      return rowsByTable.semantic ?? [];
    }
    if (/INSERT INTO platform\.tool_capabilities/.test(text)) {
      const [
        id,
        capability_id,
        provider,
        version,
        connection_type,
        operation,
        input_schema,
        output_schema,
        risk_class,
        reversibility,
        effect_signature,
        scopes,
        enabled,
        route,
        transport,
        source_kind,
        registration_origin,
        review_status,
      ] = values;
      rowsByTable.tools = [
        {
          id,
          capability_id,
          provider,
          version,
          connection_type,
          operation,
          input_schema,
          output_schema,
          risk_class,
          reversibility,
          effect_signature,
          scopes,
          enabled,
          route,
          transport,
          source_kind,
          registration_origin,
          review_status,
        },
      ];
    }
    if (/FROM platform\.tool_capabilities/.test(text)) {
      return rowsByTable.tools ?? [];
    }
    if (/FROM platform\.capability_routes/.test(text)) {
      return rowsByTable.routes ?? [];
    }
    if (/FROM spine\.connection_binding/.test(text)) {
      return rowsByTable.bindings ?? [];
    }
    if (/FROM platform\.host_environment_inventory/.test(text)) {
      return rowsByTable.hostAssets ?? [];
    }
    return [];
  };
  return { sql, calls };
}

const semantic: SemanticCapability = {
  id: "crm.account.update",
  domain: "crm",
  name: "Update account",
  description: "Update a customer account",
  inputSchema: { type: "object" },
  semanticIntent: "Update the account in its source system",
  evidenceRequirements: ["expected_effects"],
  policyRefs: ["policy.crm.write"],
};

const managedTool: ToolCapability = {
  id: "pipedream.salesforce.account.update@1",
  capabilityId: semantic.id,
  provider: "pipedream",
  version: "1",
  connectionType: "pipedream_connect",
  operation: "salesforce-account-update",
  inputSchema: { type: "object" },
  riskClass: "medium",
  reversibility: "compensatable",
  effectSignature: {
    kind: "crm_account",
    operation: "update",
    targetType: "account",
  },
  scopes: ["crm:write"],
  enabled: true,
  sourceKind: "managed",
  route: "connector",
  transport: "host_api",
};

const route: CapabilityRouteDescriptor = {
  capabilityId: semantic.id,
  connectionBindingId: "cnb_host_001",
  routeId: "route_host_account_update",
  toolOrActionName: "salesforce-account-update",
  transport: "mcp",
  riskClass: "external_write",
  requiresApproval: true,
  allowedRoles: ["sales_manager"],
  allowedTaskTypes: ["account_update"],
  estimatedCost: "low",
  latencyClass: "standard",
};

const binding: ConnectionBinding = {
  id: route.connectionBindingId,
  tenantId: "tenant_001",
  workspaceId: "workspace_001",
  host: "customer-host",
  provider: "salesforce",
  transport: "mcp",
  authorizationStatus: "active",
  grantedScopes: ["crm:write"],
  discoveredAt: "2026-09-14T09:00:00.000Z",
  capabilityVersion: "1",
  health: "healthy",
  policyRefs: ["policy.crm.write"],
};

describe("NeonCapabilityRegistryStore", () => {
  it("maps durable semantic, tool, route and binding rows into canonical contracts", async () => {
    const { sql } = fakeSql({
      semantic: [
        {
          id: semantic.id,
          domain: semantic.domain,
          name: semantic.name,
          description: semantic.description,
          input_schema: semantic.inputSchema,
          output_schema: null,
          semantic_intent: semantic.semanticIntent,
          evidence_requirements: semantic.evidenceRequirements,
          policy_refs: semantic.policyRefs,
        },
      ],
      tools: [
        {
          id: managedTool.id,
          capability_id: managedTool.capabilityId,
          provider: managedTool.provider,
          version: managedTool.version,
          connection_type: managedTool.connectionType,
          operation: managedTool.operation,
          input_schema: managedTool.inputSchema,
          output_schema: null,
          risk_class: managedTool.riskClass,
          reversibility: managedTool.reversibility,
          effect_signature: managedTool.effectSignature,
          scopes: managedTool.scopes,
          enabled: true,
          route: managedTool.route,
          transport: managedTool.transport,
          source_kind: managedTool.sourceKind,
          registration_origin: "discovered",
          review_status: "pending",
        },
      ],
      routes: [
        {
          route_id: route.routeId,
          tenant_id: binding.tenantId,
          workspace_id: binding.workspaceId,
          capability_id: route.capabilityId,
          connection_binding_id: route.connectionBindingId,
          tool_or_action_name: route.toolOrActionName,
          transport: route.transport,
          risk_class: route.riskClass,
          requires_approval: route.requiresApproval,
          allowed_roles: route.allowedRoles,
          allowed_task_types: route.allowedTaskTypes,
          estimated_cost: route.estimatedCost,
          latency_class: route.latencyClass,
        },
      ],
      bindings: [
        {
          id: binding.id,
          tenant_id: binding.tenantId,
          workspace_id: binding.workspaceId,
          host: binding.host,
          provider: binding.provider,
          transport: binding.transport,
          authorization_status: binding.authorizationStatus,
          granted_scopes: binding.grantedScopes,
          discovered_at: binding.discoveredAt,
          expires_at: null,
          capability_version: binding.capabilityVersion,
          health: binding.health,
          policy_refs: binding.policyRefs,
        },
      ],
    });
    const store = new NeonCapabilityRegistryStore(sql);

    await expect(store.getSemantic(semantic.id)).resolves.toEqual(canonicalSemantic(semantic.id));
    await expect(store.listTools(semantic.id)).resolves.toEqual([
      { ...managedTool, enabled: false },
    ]);
    await expect(
      store.listRoutes({
        tenantId: binding.tenantId,
        workspaceId: binding.workspaceId,
        capabilityId: semantic.id,
      })
    ).resolves.toEqual([route]);
    await expect(
      store.listBindings({
        tenantId: binding.tenantId,
        workspaceId: binding.workspaceId,
        capabilityId: semantic.id,
      })
    ).resolves.toEqual([binding]);
  });

  it("forces newly discovered mutating tools disabled even if an inventory caller claims approval", async () => {
    const { sql, calls } = fakeSql({});
    const store = new NeonCapabilityRegistryStore(sql);
    const registration: CapabilityToolRegistration = {
      sourceKind: "managed",
      registrationOrigin: "discovered",
      reviewStatus: "pending",
    };

    await store.upsertTool(managedTool, registration);

    const write = calls.find((call) => /INSERT INTO platform\.tool_capabilities/.test(call.text));
    expect(write).toBeDefined();
    expect(write?.values).toContain(false);
    expect(write?.values).not.toContain("approved");
  });

  it("persists route policy without persisting provider credentials", async () => {
    const routeRow = {
      route_id: route.routeId,
      capability_id: route.capabilityId,
      connection_binding_id: route.connectionBindingId,
      tool_or_action_name: route.toolOrActionName,
      transport: route.transport,
      risk_class: route.riskClass,
      requires_approval: route.requiresApproval,
      allowed_roles: route.allowedRoles,
      allowed_task_types: route.allowedTaskTypes,
      estimated_cost: route.estimatedCost,
      latency_class: route.latencyClass,
    };
    const calls: Call[] = [];
    const sql: NeonSqlFunction = async (strings, ...values) => {
      const text = strings.join("?");
      calls.push({ text, values });
      return text.includes("INSERT INTO platform.capability_routes")
        ? [{ route_id: route.routeId }]
        : [routeRow];
    };
    const store = new NeonCapabilityRegistryStore(sql);
    await store.upsertRoute(route, binding.tenantId, binding.workspaceId);

    const write = calls.find((call) => /INSERT INTO platform\.capability_routes/.test(call.text));
    expect(write).toBeDefined();
    expect(write?.values).toContain(route.connectionBindingId);
    expect(write?.text.toLowerCase()).not.toContain("token");
    expect(write?.text.toLowerCase()).not.toContain("credential");
  });

  it("reads ConnectionBinding from canonical Spine but exposes no binding write method", async () => {
    const { sql, calls } = fakeSql({ bindings: [] });
    const store = new NeonCapabilityRegistryStore(sql);

    await store.listBindings({
      tenantId: "tenant_001",
      workspaceId: "workspace_001",
    });

    const read = calls.find((call) => /FROM spine\.connection_binding/.test(call.text));
    expect(read?.text).toMatch(/tenant_id\s*=\s*\?/);
    expect(read?.text).toMatch(/workspace_id\s*=\s*\?/);
    expect("upsertBinding" in store).toBe(false);
    expect("revokeBinding" in store).toBe(false);
  });

  it("upserts host environment assets idempotently on the natural key without credentials", async () => {
    const { sql, calls } = fakeSql({});
    const store = new NeonCapabilityRegistryStore(sql);
    const asset: HostEnvironmentAsset = {
      id: "hei_tenant_001_host_mcp_server_github",
      host: "devin",
      assetKind: "mcp_server",
      assetId: "github",
      provider: "github",
      transport: "mcp",
      capabilityClasses: ["repo.read", "repo.write", "issue.manage", "pull_request.manage"],
      lifecycleState: "attached",
      authorizationState: "authenticated",
      healthState: "healthy",
      inventoryEpoch: 1,
      evidence: { probe: "get_me", probeResult: "ok" },
    };

    await store.upsertHostAsset(asset, "tenant_001", "workspace_001");
    await store.upsertHostAsset(asset, "tenant_001", "workspace_001");

    const writes = calls.filter((call) => /INSERT INTO platform\.host_environment_inventory/.test(call.text));
    expect(writes).toHaveLength(2);
    expect(writes[0]?.text).toMatch(
      /ON CONFLICT \(tenant_id, workspace_id, host, asset_kind, asset_id\)\s+DO UPDATE/
    );
    expect(writes[0]?.text).toMatch(/COALESCE\(\?::timestamptz, now\(\)\)/);
    expect(writes[0]?.text.toLowerCase()).not.toContain("token");
    expect(writes[0]?.text.toLowerCase()).not.toContain("credential");
    expect(writes[0]?.values).toContain("mcp_server");
    expect(writes[0]?.values).toContain("tenant_001");
    expect(writes[0]?.values).toContain("workspace_001");
  });

  it("records discovered-but-unauthorized and degraded assets verbatim — discovery is not eligibility", async () => {
    const { sql, calls } = fakeSql({});
    const store = new NeonCapabilityRegistryStore(sql);
    const unauthorized: HostEnvironmentAsset = {
      id: "hei_tenant_001_host_mcp_server_pipedrive",
      host: "devin",
      assetKind: "mcp_server",
      assetId: "pipedrive-openapi",
      provider: "pipedrive",
      transport: "mcp",
      capabilityClasses: ["crm.account.read", "crm.deal.manage"],
      lifecycleState: "attached",
      authorizationState: "unauthorized",
      healthState: "healthy",
      evidence: { probe: "getCurrencies", probeResult: "401" },
    };

    await store.upsertHostAsset(unauthorized, "tenant_001", "workspace_001");

    const write = calls.find((call) => /INSERT INTO platform\.host_environment_inventory/.test(call.text));
    expect(write?.values).toContain("unauthorized");
    expect(write?.values).toContain("attached");
    expect(write?.values).not.toContain("active");
  });

  it("lists host assets always scoped to tenant and workspace with optional host/kind filters", async () => {
    const row = {
      id: "hei_tenant_001_host_mcp_server_github",
      tenant_id: "tenant_001",
      workspace_id: "workspace_001",
      host: "devin",
      asset_kind: "mcp_server",
      asset_id: "github",
      provider: "github",
      transport: "mcp",
      capability_classes: ["repo.read"],
      lifecycle_state: "attached",
      authorization_state: "authenticated",
      health_state: "healthy",
      observed_at: "2026-09-30T00:00:00.000Z",
      inventory_epoch: 1,
      evidence: { probe: "get_me" },
    };
    const { sql, calls } = fakeSql({ hostAssets: [row] });
    const store = new NeonCapabilityRegistryStore(sql);

    const assets = await store.listHostAssets({
      tenantId: "tenant_001",
      workspaceId: "workspace_001",
      host: "devin",
      assetKind: "mcp_server",
    });

    const read = calls.find((call) => /FROM platform\.host_environment_inventory/.test(call.text));
    expect(read?.text).toMatch(/tenant_id\s*=\s*\?/);
    expect(read?.text).toMatch(/workspace_id\s*=\s*\?/);
    expect(read?.text).toMatch(/host\s*=\s*\?/);
    expect(read?.text).toMatch(/asset_kind\s*=\s*\?/);
    expect(assets).toHaveLength(1);
    expect(assets[0]).toMatchObject({
      id: row.id,
      host: "devin",
      assetKind: "mcp_server",
      assetId: "github",
      lifecycleState: "attached",
      authorizationState: "authenticated",
      healthState: "healthy",
      inventoryEpoch: 1,
    });
    expect(assets[0]?.capabilityClasses).toEqual(["repo.read"]);
  });
});
