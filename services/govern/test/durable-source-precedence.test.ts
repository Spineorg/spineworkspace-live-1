import { describe, expect, it } from "vitest";

import type {
  CapabilityRouteDescriptor,
  ConnectionBinding,
  SemanticCapability,
  ToolCapability,
} from "@spineworkspace/capability";
import runtime from "../src/runtime";
import type { Env } from "../src/index";
import { FakeD1 } from "./fake-d1";

const tenantId = "tenant_001";
const workspaceId = "workspace_001";
const capabilityId = "crm.account.update";

const semantic: SemanticCapability = {
  id: capabilityId,
  domain: "crm",
  name: "Update account",
  description: "Update an account",
  inputSchema: { type: "object" },
};

const hostTool: ToolCapability = {
  id: "host.salesforce.account.update@1",
  capabilityId,
  provider: "salesforce",
  version: "1",
  connectionType: "host_binding",
  operation: "account.update",
  inputSchema: { type: "object" },
  riskClass: "medium",
  reversibility: "compensatable",
  effectSignature: { kind: "crm_account", operation: "update", targetType: "account" },
  scopes: ["crm:write"],
  enabled: true,
  sourceKind: "host",
  route: "mcp_pool",
  transport: "mcp",
};

const managedTool: ToolCapability = {
  id: "pipedream.salesforce.account.update@1",
  capabilityId,
  provider: "pipedream",
  version: "1",
  connectionType: "pipedream_connect",
  operation: "salesforce-account-update",
  inputSchema: { type: "object" },
  riskClass: "medium",
  reversibility: "compensatable",
  effectSignature: { kind: "crm_account", operation: "update", targetType: "account" },
  scopes: ["crm:write"],
  enabled: true,
  sourceKind: "managed",
  route: "connector",
  transport: "host_api",
};

const nativeTool: ToolCapability = {
  id: "salesforce.account.update@3",
  capabilityId,
  provider: "salesforce",
  version: "3",
  connectionType: "salesforce",
  operation: "sobjects.Account.patch",
  inputSchema: { type: "object" },
  riskClass: "medium",
  reversibility: "compensatable",
  effectSignature: { kind: "crm_account", operation: "update", targetType: "account" },
  scopes: ["crm:write"],
  enabled: true,
  sourceKind: "iw-native",
  route: "connector",
  transport: "native_oauth",
};

const hostBinding: ConnectionBinding = {
  id: "cnb_host_001",
  tenantId,
  workspaceId,
  host: "customer-host",
  provider: "salesforce",
  transport: "mcp",
  authorizationStatus: "active",
  grantedScopes: ["crm:write"],
  discoveredAt: "2026-09-14T00:00:00.000Z",
  capabilityVersion: "1",
  health: "healthy",
  policyRefs: ["policy.crm.write"],
};

const hostRoute: CapabilityRouteDescriptor = {
  capabilityId,
  connectionBindingId: hostBinding.id,
  routeId: "route_host_update",
  toolOrActionName: hostTool.operation,
  transport: "mcp",
  riskClass: "external_write",
  requiresApproval: true,
  allowedRoles: ["Manager"],
  allowedTaskTypes: ["account_update"],
};

const readCapabilityId = "crm.account.read";

const readSemantic: SemanticCapability = {
  id: readCapabilityId,
  domain: "crm",
  name: "Read account",
  description: "Read an account",
  inputSchema: { type: "object" },
};

const spineCanonicalReadTool: ToolCapability = {
  id: "spine.crm.account.read@1",
  capabilityId: readCapabilityId,
  provider: "spine",
  version: "1",
  connectionType: "spine_native",
  operation: "spine.read.crm.account.read",
  inputSchema: { type: "object" },
  riskClass: "read",
  reversibility: "reversible",
  effectSignature: { kind: "crm_account", operation: "read", targetType: "account" },
  scopes: ["spine:read"],
  enabled: true,
  sourceKind: "spine-canonical",
  route: "spine_plane",
  transport: "local",
};

const managedReadTool: ToolCapability = {
  id: "pipedream.salesforce.account.read@1",
  capabilityId: readCapabilityId,
  provider: "pipedream",
  version: "1",
  connectionType: "pipedream_connect",
  operation: "salesforce-account-read",
  inputSchema: { type: "object" },
  riskClass: "read",
  reversibility: "reversible",
  effectSignature: { kind: "crm_account", operation: "read", targetType: "account" },
  scopes: ["crm:read"],
  enabled: true,
  sourceKind: "managed",
  route: "connector",
  transport: "host_api",
};

class RegistryFetcher {
  constructor(private readonly hostAvailable: boolean) {}

  async fetch(input: Request | string, init?: RequestInit): Promise<Response> {
    const request = input instanceof Request ? input : new Request(String(input), init);
    const url = new URL(request.url);

    if (url.pathname.endsWith(`/semantic/${capabilityId}`)) {
      return Response.json({ found: true, capability: semantic });
    }
    if (url.pathname.endsWith(`/semantic/${readCapabilityId}`)) {
      return Response.json({ found: true, capability: readSemantic });
    }
    if (url.pathname.endsWith("/tools")) {
      const cid = url.searchParams.get("capabilityId");
      const all = [hostTool, managedTool, nativeTool, spineCanonicalReadTool, managedReadTool];
      const tools = cid ? all.filter((tool) => tool.capabilityId === cid) : all;
      return Response.json({ tools, total: tools.length });
    }
    if (url.pathname.endsWith("/routes")) {
      return Response.json({
        routes: this.hostAvailable ? [hostRoute] : [],
        total: this.hostAvailable ? 1 : 0,
      });
    }
    if (url.pathname.endsWith("/bindings")) {
      return Response.json({
        bindings: this.hostAvailable ? [hostBinding] : [],
        total: this.hostAvailable ? 1 : 0,
      });
    }

    return Response.json({ error: "not_found" }, { status: 404 });
  }
}

const actorHeaders = {
  "content-type": "application/json",
  "x-tenant-id": tenantId,
  "x-workspace-id": workspaceId,
  "x-actor-id": "actor_001",
  "x-actor-type": "human",
  "x-actor-roles": "Manager",
  "x-actor-permissions": "capability.execute,crm:write",
  "x-service-secret": "svc-secret",
};

function seedConnection(db: FakeD1, source: "managed" | "iw-native") {
  db.tables.tenant_connections.push(
    source === "managed"
      ? {
          id: "conn_managed_001",
          tenant_id: tenantId,
          workspace_id: workspaceId,
          connector_id: "pipedream-connect",
          connection_type: "pipedream_connect",
          provider: "pipedream",
          granted_scopes: JSON.stringify(["crm:write"]),
          status: "healthy",
          owner_actor_id: null,
          last_checked_at: "2026-09-14T00:00:00.000Z",
        }
      : {
          id: "conn_native_001",
          tenant_id: tenantId,
          workspace_id: workspaceId,
          connector_id: "iw-salesforce",
          connection_type: "salesforce",
          provider: "salesforce",
          granted_scopes: JSON.stringify(["crm:write"]),
          status: "healthy",
          owner_actor_id: null,
          last_checked_at: "2026-09-14T00:00:00.000Z",
        }
  );
}

async function prepare(options: {
  hostAvailable: boolean;
  connections: Array<"managed" | "iw-native">;
  capability?: string;
  permissions?: string;
}) {
  const db = new FakeD1();
  db.tables.tenants.push({id:tenantId,status:"active"});
  db.tables.workspaces.push({id:workspaceId,tenant_id:tenantId});
  db.tables.tenant_users.push({id:"membership_001",principal_id:"actor_001",tenant_id:tenantId,status:"active",role:"manager",metadata:null});
  for (const source of options.connections) seedConnection(db, source);

  const env = {
    DB: db,
    CONNECTIONS_DB: db,
    ENVIRONMENT: "production",
    SERVICE_SECRET: "svc-secret",
    APPROVAL_SIGNING_SECRET: "approval-secret",
    INTEGRATION_MANAGEMENT: new RegistryFetcher(options.hostAvailable) as unknown as Fetcher,
  } satisfies Env;

  const response = await runtime.request(
    "/v1/capability/prepare",
    {
      method: "POST",
      headers: options.permissions
        ? { ...actorHeaders, "x-actor-permissions": options.permissions }
        : actorHeaders,
      body: JSON.stringify({
        capability_id: options.capability ?? capabilityId,
        input: { accountId: "acc_001", status: "active" },
        expected_effects: [{ targetId: "acc_001", description: "Account effect" }],
        evidence: [],
      }),
    },
    env
  );

  const body = (await response.json()) as {
    provenance?: {
      source?: string;
      tool_capability?: string;
      connection_id?: string;
    };
  };
  return { response, body };
}

describe("Governance durable source precedence", () => {
  it("chooses host when host, managed and IW-native are all available", async () => {
    const { response, body } = await prepare({
      hostAvailable: true,
      connections: ["managed", "iw-native"],
    });

    expect(response.status).toBe(201);
    expect(body.provenance).toMatchObject({
      source: "host",
      tool_capability: hostTool.id,
      connection_id: hostBinding.id,
    });
  });

  it("falls through to managed when no usable host binding exists", async () => {
    const { response, body } = await prepare({
      hostAvailable: false,
      connections: ["managed", "iw-native"],
    });

    expect(response.status).toBe(201);
    expect(body.provenance).toMatchObject({
      source: "managed",
      tool_capability: managedTool.id,
      connection_id: "conn_managed_001",
    });
  });

  it("falls through to IW-native only when host and managed are unavailable", async () => {
    const { response, body } = await prepare({
      hostAvailable: false,
      connections: ["iw-native"],
    });

    expect(response.status).toBe(201);
    expect(body.provenance).toMatchObject({
      source: "iw-native",
      tool_capability: nativeTool.id,
      connection_id: "conn_native_001",
    });
  });

  it("serves a declared canonical read ahead of a live managed connection", async () => {
    const { response, body } = await prepare({
      hostAvailable: false,
      connections: ["managed"],
      capability: readCapabilityId,
      permissions: "capability.execute,spine:read,crm:read",
    });

    expect(response.status).toBe(201);
    expect(body.provenance).toMatchObject({
      source: "spine-canonical",
      tool_capability: spineCanonicalReadTool.id,
      connection_id: `spine:canonical:${tenantId}:${workspaceId}`,
    });
  });
});
