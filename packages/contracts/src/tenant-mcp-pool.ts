/**
 * Tenant-Scoped MCP Pool Configuration
 *
 * Each tenant gets their own MCP pool configuration.
 * Development tenant (us) uses dev pool.
 * Customer Zero tenant uses production pool.
 *
 * Data flow: Neon (canonical) → D1 (cache/binding) → Gateway → Workers
 *
 * Connection Fabric owns provider auth. Live connector rows are references to
 * a ConnectionBinding. `LEGACY_MCP_POOL_CONNECTORS` keeps the previous
 * auth-bearing rows for classification only; they are not served and they
 * are not deleted until a binding is validated.
 */

// ─── Tenant MCP Pool Config ───────────────────────────────────────────────

export interface TenantMCPoolConfig {
  tenant_id: string;
  tenant_name: string;
  profile: "development" | "customer_zero" | "production";

  // MCP Pool settings
  mcp_pool: {
    enabled: boolean;
    max_connections: number;
    timeout_ms: number;
    retry_attempts: number;
  };

  // References to Connection Fabric. MCP Pool does not own provider auth.
  connectors: McpPoolConnectionRef[];

  // Tool registry
  tools: ToolRegistration[];

  // Agent registry
  agents: AgentRegistration[];

  // Governance
  governance: TenantGovernanceConfig;

  // Data flow
  data_flow: DataFlowConfig;
}

export interface McpPoolConnectionRef {
  connector_id: string;
  provider: string;
  /** Connection Fabric binding. No token, secret, or OAuth material. */
  connection_binding_id: string;
  status: "active" | "inactive" | "error" | "pending";
  last_sync_at?: string;
  health: "healthy" | "degraded" | "down";
}

/**
 * Auth-bearing MCP connector rows kept for migration classification.
 * Do not serve these as the live pool. Do not delete them until the
 * ConnectionBinding reference is validated.
 */
export interface LegacyMcpPoolConnector {
  connector_id: string;
  provider: string;
  status: "active" | "inactive" | "error" | "pending";
  auth_type: "oauth" | "api_key" | "bearer" | "none";
  scopes: string[];
  config: Record<string, unknown>;
  health: "healthy" | "degraded" | "down";
}

export const LEGACY_MCP_POOL_CONNECTORS: readonly LegacyMcpPoolConnector[] = [
  {
    connector_id: "dev-gmail",
    provider: "gmail",
    status: "active",
    auth_type: "oauth",
    scopes: ["read", "send"],
    config: { mode: "sandbox" },
    health: "healthy",
  },
  {
    connector_id: "dev-slack",
    provider: "slack",
    status: "active",
    auth_type: "oauth",
    scopes: ["messages", "channels"],
    config: { mode: "sandbox" },
    health: "healthy",
  },
  {
    connector_id: "cz-hubspot",
    provider: "hubspot",
    status: "active",
    auth_type: "oauth",
    scopes: ["crm.read", "crm.write", "contacts", "deals"],
    config: { mode: "production" },
    health: "healthy",
  },
  {
    connector_id: "cz-salesforce",
    provider: "salesforce",
    status: "active",
    auth_type: "oauth",
    scopes: ["api", "refresh_token"],
    config: { mode: "production" },
    health: "healthy",
  },
  {
    connector_id: "cz-slack",
    provider: "slack",
    status: "active",
    auth_type: "oauth",
    scopes: ["messages", "channels", "users"],
    config: { mode: "production" },
    health: "healthy",
  },
];

export interface ToolRegistration {
  tool_id: string;
  name: string;
  description: string;
  capability: string;
  input_schema: Record<string, unknown>;
  output_schema?: Record<string, unknown>;
  permissions: string[];
  governance: {
    risk: "low" | "medium" | "high" | "critical";
    approval_required: boolean;
  };
  status: "active" | "deprecated" | "experimental";
}

export interface AgentRegistration {
  agent_id: string;
  name: string;
  type: "triage" | "twin" | "collaboration-log" | "custom";
  capabilities: string[];
  status: "active" | "paused" | "offline";
  config: Record<string, unknown>;
}

export interface TenantGovernanceConfig {
  approval_required: boolean;
  auto_approve_below: string;
  audit_retention_days: number;
  policy_version: string;
}

export interface DataFlowConfig {
  canonical_store: "neon" | "d1" | "both";
  tunnel: {
    enabled: boolean;
    source: "neon";
    destination: "d1";
    sync_interval_ms: number;
  };
  binding: {
    type: "d1" | "kv" | "r2";
    namespace: string;
  };
  read_path: "spine" | "connector" | "cache";
  write_path: "spine" | "connector" | "both";
}

// ─── Development Tenant (Us) ──────────────────────────────────────────────

export const DEVELOPMENT_TENANT_CONFIG: TenantMCPoolConfig = {
  tenant_id: "dev-tenant-001",
  tenant_name: "SpineWorkspace Development",
  profile: "development",
  mcp_pool: {
    enabled: true,
    max_connections: 100,
    timeout_ms: 30000,
    retry_attempts: 3,
  },
  connectors: [
    {
      connector_id: "dev-gmail",
      provider: "gmail",
      connection_binding_id: "cnb_migrate_dev_gmail",
      status: "pending",
      health: "down",
    },
    {
      connector_id: "dev-slack",
      provider: "slack",
      connection_binding_id: "cnb_migrate_dev_slack",
      status: "pending",
      health: "down",
    },
  ],
  tools: [
    {
      tool_id: "dev-kb-write",
      name: "Write Knowledge",
      description: "Write to Knowledge Bank",
      capability: "knowledge.write",
      input_schema: { type: "object", properties: { content: { type: "string" } } },
      permissions: ["kb.write"],
      governance: { risk: "low", approval_required: false },
      status: "active",
    },
  ],
  agents: [
    {
      agent_id: "dev-triage",
      name: "Development Triage",
      type: "triage",
      capabilities: ["signal.filter", "intent.classify"],
      status: "active",
      config: { mode: "debug" },
    },
  ],
  governance: {
    approval_required: false,
    auto_approve_below: "medium",
    audit_retention_days: 30,
    policy_version: "1.0.0",
  },
  data_flow: {
    canonical_store: "neon",
    tunnel: { enabled: true, source: "neon", destination: "d1", sync_interval_ms: 60000 },
    binding: { type: "d1", namespace: "dev-spine" },
    read_path: "spine",
    write_path: "both",
  },
};

// ─── Customer Zero Tenant (Production) ─────────────────────────────────────

export const CUSTOMER_ZERO_TENANT_CONFIG: TenantMCPoolConfig = {
  tenant_id: "cz-tenant-001",
  tenant_name: "Customer Zero",
  profile: "customer_zero",
  mcp_pool: {
    enabled: true,
    max_connections: 500,
    timeout_ms: 60000,
    retry_attempts: 5,
  },
  connectors: [
    {
      connector_id: "cz-hubspot",
      provider: "hubspot",
      connection_binding_id: "cnb_migrate_cz_hubspot",
      status: "pending",
      health: "down",
    },
    {
      connector_id: "cz-salesforce",
      provider: "salesforce",
      connection_binding_id: "cnb_migrate_cz_salesforce",
      status: "pending",
      health: "down",
    },
    {
      connector_id: "cz-slack",
      provider: "slack",
      connection_binding_id: "cnb_migrate_cz_slack",
      status: "pending",
      health: "down",
    },
  ],
  tools: [
    {
      tool_id: "cz-crm-read",
      name: "CRM Read",
      description: "Read CRM entities",
      capability: "crm.account.read",
      input_schema: {
        type: "object",
        properties: { entity_type: { type: "string" }, id: { type: "string" } },
      },
      permissions: ["crm.read"],
      governance: { risk: "low", approval_required: false },
      status: "active",
    },
    {
      tool_id: "cz-crm-write",
      name: "CRM Write",
      description: "Write CRM entities",
      capability: "crm.account.update",
      input_schema: {
        type: "object",
        properties: {
          entity_type: { type: "string" },
          id: { type: "string" },
          data: { type: "object" },
        },
      },
      permissions: ["crm.write"],
      governance: { risk: "medium", approval_required: true },
      status: "active",
    },
  ],
  agents: [
    {
      agent_id: "cz-triage",
      name: "Production Triage",
      type: "triage",
      capabilities: ["signal.filter", "intent.classify"],
      status: "active",
      config: { mode: "production" },
    },
    {
      agent_id: "cz-twin",
      name: "Production Twin",
      type: "twin",
      capabilities: ["context.store", "context.recall", "proposal.generate"],
      status: "active",
      config: { mode: "production" },
    },
    {
      agent_id: "cz-collaboration-log",
      name: "Production Collaboration Log",
      type: "collaboration-log",
      capabilities: ["task.execute", "connector.invoke"],
      status: "active",
      config: { mode: "production" },
    },
  ],
  governance: {
    approval_required: true,
    auto_approve_below: "low",
    audit_retention_days: 365,
    policy_version: "1.0.0",
  },
  data_flow: {
    canonical_store: "neon",
    tunnel: { enabled: true, source: "neon", destination: "d1", sync_interval_ms: 30000 },
    binding: { type: "d1", namespace: "cz-spine" },
    read_path: "spine",
    write_path: "spine",
  },
};

// ─── Tenant Config Store ───────────────────────────────────────────────────

export function getTenantConfig(tenantId: string): TenantMCPoolConfig | undefined {
  if (tenantId === DEVELOPMENT_TENANT_CONFIG.tenant_id) return DEVELOPMENT_TENANT_CONFIG;
  if (tenantId === CUSTOMER_ZERO_TENANT_CONFIG.tenant_id) return CUSTOMER_ZERO_TENANT_CONFIG;
  return undefined;
}

export function listTenantConfigs(): TenantMCPoolConfig[] {
  return [DEVELOPMENT_TENANT_CONFIG, CUSTOMER_ZERO_TENANT_CONFIG];
}
