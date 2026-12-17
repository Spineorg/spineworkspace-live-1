/**
 * Unified Kernel Connector
 *
 * Connects MCP with:
 * - Spine (canonical data layer)
 * - ADK (Agent Development Kit)
 * - Orchestrator (execution engine)
 * - Discovery (capability discovery)
 * - Tools and Agents
 *
 * Enables:
 * - Agent-to-agent communication during development
 * - Tool memory visibility
 * - Capability resolution
 * - Governed execution
 */

import {
  createLoader,
  type LoaderConfig,
  type LoaderContext,
  type RawSourceData,
} from "@spineworkspace/loader";
import {
  createNormalizer,
  type NormalizerConfig,
  type NormalizerContext,
  type NormalizedEntity,
} from "@spineworkspace/normalizer";
import {
  Orchestrator,
  createOrchestrator,
  type OrchestratorConfig,
  type CapabilityRequest,
  type ExecutionContext,
  type ExecutionPlan,
} from "@spineworkspace/orchestrator";
import {
  getProjectConfig,
  getCloudflareBindings,
  getNeonConfig,
  getAgentMemoryConfig,
  getGatewayConfig,
  getSpineConfig,
  type TenantMCPConfig,
  type CloudflareBindings,
  type NeonConfig,
  type AgentMemoryConfig,
  type GatewayConfig,
  type SpineConfig,
} from "@spineworkspace/contracts";
import {
  getTenantSpineSchema,
  type TenantSpineSchema,
  type BusinessContext,
  type BusinessKPIs,
} from "@spineworkspace/spine-schema";

// ─── Types ─────────────────────────────────────────────────────────────────

export interface KernelConnectorConfig {
  tenant_id: string;
  project_id: string;
  profile: "development" | "customer-zero" | "production" | "staging";
}

/**
 * MCP Pool Resolution:
 *
 * Development profile → dev MCP pool under dev tenant_id
 * Customer Zero profile → production MCP pool under CZ tenant_id
 *
 * The MCP pool is tenant-scoped, not generic.
 */

export interface KernelConnectorContext {
  tenant_id: string;
  user_id: string;
  role: string;
  tier: string;
  connected_sources: string[];
  allowed_entity_types: string[];
}

export interface AgentToAgentMessage {
  id: string;
  from_agent: string;
  to_agent: string;
  message_type: "request" | "response" | "event" | "heartbeat";
  payload: Record<string, unknown>;
  correlation_id?: string;
  timestamp: string;
}

export interface ToolMemoryEntry {
  tool_id: string;
  tool_name: string;
  capability: string;
  last_used: string;
  usage_count: number;
  memory_scope: "user" | "team" | "organization" | "tenant";
  data: Record<string, unknown>;
}

export interface DiscoveryResult {
  connectors: ConnectorInfo[];
  capabilities: CapabilityInfo[];
  agents: AgentInfo[];
  tools: ToolInfo[];
}

export interface ConnectorInfo {
  id: string;
  name: string;
  provider: string;
  status: "connected" | "disconnected" | "error";
  capabilities: string[];
}

export interface CapabilityInfo {
  id: string;
  name: string;
  description: string;
  providers: string[];
  channels: string[];
  governance: {
    risk: "low" | "medium" | "high" | "critical";
    approval_required: boolean;
  };
}

export interface AgentInfo {
  id: string;
  name: string;
  type: "triage" | "twin" | "co-worker";
  status: "active" | "inactive" | "error";
  capabilities: string[];
}

export interface ToolInfo {
  id: string;
  name: string;
  capability: string;
  mcp_server: string;
  status: "available" | "unavailable" | "error";
}

// ─── Kernel Connector ──────────────────────────────────────────────────────

export class KernelConnector {
  private config: TenantMCPConfig;
  private loader;
  private normalizer;
  private orchestrator;

  constructor(private kernelConfig: KernelConnectorConfig) {
    const projectConfig = getProjectConfig(kernelConfig.tenant_id);
    if (!projectConfig) {
      throw new Error(`No project config found for tenant: ${kernelConfig.tenant_id}`);
    }
    this.config = projectConfig;

    // Initialize Loader
    this.loader = createLoader({
      tenant_id: kernelConfig.tenant_id,
      normalizer_url: this.config.gateway.GATEWAY_URL,
      store_url: this.config.gateway.GATEWAY_URL,
      pipeline_queue: this.config.cloudflare.QUEUES?.PIPELINE_QUEUE || "pipeline",
      max_retries: this.config.mcp_pool.retry_attempts,
      timeout_ms: this.config.mcp_pool.timeout_ms,
    });

    // Initialize Normalizer
    this.normalizer = createNormalizer({
      tenant_id: kernelConfig.tenant_id,
      schema_version: "1.0.0",
      allowed_entity_types: [
        "account",
        "contact",
        "opportunity",
        "deal",
        "project",
        "task",
        "document",
        "meeting",
        "email",
        "message",
        "event",
        "signal",
      ],
      canonical_fields: {
        account: ["id", "name", "domain", "industry", "status"],
        contact: ["id", "name", "email", "phone", "title"],
        opportunity: ["id", "name", "amount", "stage", "close_date"],
        deal: ["id", "name", "amount", "stage", "close_date"],
        project: ["id", "name", "status", "owner"],
        task: ["id", "title", "status", "assignee", "due_date"],
        document: ["id", "title", "type", "content", "owner"],
        meeting: ["id", "title", "start_time", "end_time", "attendees"],
        email: ["id", "subject", "from", "to", "body"],
        message: ["id", "content", "sender", "channel"],
        event: ["id", "type", "source", "timestamp", "data"],
        signal: ["id", "type", "source", "confidence", "data"],
      },
    });

    // Initialize Orchestrator
    this.orchestrator = createOrchestrator({
      tenant_id: kernelConfig.tenant_id,
      max_concurrent_executions: this.config.mcp_pool.max_connections,
      default_timeout_ms: this.config.mcp_pool.timeout_ms,
      governance_policies: [],
    });
  }

  // ─── Data Ingestion ──────────────────────────────────────────────────────

  /**
   * Ingest data through the loader → normalizer pipeline
   */
  async ingestData(data: RawSourceData, ctx: LoaderContext): Promise<NormalizedEntity> {
    // Step 1: Load data through the pipeline
    const loadResult = await this.loader.load(data, ctx);

    if (!loadResult.success) {
      throw new Error(`Load failed: ${loadResult.errors?.join(", ")}`);
    }

    // Step 2: Normalize the data
    const normalizerCtx: NormalizerContext = {
      tenant_id: ctx.tenant_id,
      entity_type: data.entity_type,
      source: data.source,
      category: ctx.category,
      user_id: ctx.user_id,
      account_id: ctx.account_id,
    };

    const normalized = await this.normalizer.normalize(data.data, normalizerCtx);

    return normalized;
  }

  // ─── Capability Resolution ───────────────────────────────────────────────

  /**
   * Resolve capabilities for a given intent
   */
  async resolveCapabilities(
    intent: string,
    ctx: KernelConnectorContext
  ): Promise<CapabilityInfo[]> {
    // In production, this would query the Gateway
    // For now, return mock capabilities
    return [
      {
        id: "crm.account.read",
        name: "Read CRM Account",
        description: "Read account data from CRM providers",
        providers: ["hubspot", "salesforce"],
        channels: ["web", "mcp", "agent"],
        governance: { risk: "low", approval_required: false },
      },
      {
        id: "crm.opportunity.update",
        name: "Update CRM Opportunity",
        description: "Update opportunity data in CRM providers",
        providers: ["hubspot", "salesforce"],
        channels: ["web", "mcp", "agent"],
        governance: { risk: "medium", approval_required: true },
      },
      {
        id: "email.message.send",
        name: "Send Email",
        description: "Send email through connected providers",
        providers: ["gmail", "outlook"],
        channels: ["web", "mcp", "agent"],
        governance: { risk: "high", approval_required: true },
      },
    ];
  }

  // ─── Agent Communication ─────────────────────────────────────────────────

  /**
   * Send message between agents
   */
  async sendAgentMessage(
    message: Omit<AgentToAgentMessage, "id" | "timestamp">
  ): Promise<AgentToAgentMessage> {
    const fullMessage: AgentToAgentMessage = {
      ...message,
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
    };

    // In production: send through D1 Log + KV Cache
    // await this.sendToD1Log(fullMessage);
    // await this.cacheInKV(fullMessage);

    return fullMessage;
  }

  /**
   * Get agent inbox
   */
  async getAgentInbox(agentId: string): Promise<AgentToAgentMessage[]> {
    // In production: query D1 Log
    return [];
  }

  // ─── Tool Memory ─────────────────────────────────────────────────────────

  /**
   * Record tool usage in memory
   */
  async recordToolMemory(
    toolId: string,
    toolName: string,
    capability: string,
    data: Record<string, unknown>,
    scope: "user" | "team" | "organization" | "tenant" = "user"
  ): Promise<ToolMemoryEntry> {
    const entry: ToolMemoryEntry = {
      tool_id: toolId,
      tool_name: toolName,
      capability,
      last_used: new Date().toISOString(),
      usage_count: 1,
      memory_scope: scope,
      data,
    };

    // In production: store in Agent Memory D1 + KV
    // await this.storeInAgentMemory(entry);

    return entry;
  }

  /**
   * Get tool memory
   */
  async getToolMemory(
    toolId: string,
    scope: "user" | "team" | "organization" | "tenant" = "user"
  ): Promise<ToolMemoryEntry[]> {
    // In production: query Agent Memory D1
    return [];
  }

  // ─── Discovery ───────────────────────────────────────────────────────────

  /**
   * Discover available resources
   */
  async discover(ctx: KernelConnectorContext): Promise<DiscoveryResult> {
    // In production: query Gateway for discovery
    return {
      connectors: [
        {
          id: "hubspot",
          name: "HubSpot",
          provider: "hubspot",
          status: "connected",
          capabilities: ["crm.account.read", "crm.contact.read", "crm.deal.read"],
        },
        {
          id: "slack",
          name: "Slack",
          provider: "slack",
          status: "connected",
          capabilities: ["messaging.send", "channel.read"],
        },
      ],
      capabilities: await this.resolveCapabilities("", ctx),
      agents: [
        {
          id: "triage",
          name: "Triage Agent",
          type: "triage",
          status: "active",
          capabilities: ["signal.filter", "intent.classify"],
        },
        {
          id: "twin",
          name: "Twin Agent",
          type: "twin",
          status: "active",
          capabilities: ["context.surface", "memory.recall", "proposal.generate"],
        },
        {
          id: "co-worker",
          name: "Co-Worker Agent",
          type: "co-worker",
          status: "active",
          capabilities: ["task.execute", "tool.invoke", "action.approve"],
        },
      ],
      tools: [
        {
          id: "get_my_continuity",
          name: "Get My Continuity",
          capability: "continuity.read",
          mcp_server: "spineworkspace-spine-network",
          status: "available",
        },
        {
          id: "search_knowledge",
          name: "Search Knowledge",
          capability: "knowledge.search",
          mcp_server: "spineworkspace-spine-network",
          status: "available",
        },
        {
          id: "propose_action",
          name: "Propose Action",
          capability: "action.propose",
          mcp_server: "spineworkspace-spine-network",
          status: "available",
        },
      ],
    };
  }

  // ─── Execution ───────────────────────────────────────────────────────────

  /**
   * Execute a capability through the orchestrator
   */
  async executeCapability(
    capability: string,
    args: Record<string, unknown>,
    ctx: KernelConnectorContext
  ): Promise<ExecutionPlan> {
    const request: CapabilityRequest = {
      capability,
      arguments: args,
      context: {
        tenant_id: ctx.tenant_id,
        user_id: ctx.user_id,
        role: ctx.role,
        tier: ctx.tier,
        connected_sources: ctx.connected_sources,
        allowed_entity_types: ctx.allowed_entity_types,
      },
    };

    const executionCtx: ExecutionContext = {
      tenant_id: ctx.tenant_id,
      user_id: ctx.user_id,
      role: ctx.role,
      tier: ctx.tier,
      connected_sources: ctx.connected_sources,
      allowed_entity_types: ctx.allowed_entity_types,
    };

    const plan = await this.orchestrator.resolve(request, executionCtx);
    return plan;
  }

  // ─── Configuration Access ────────────────────────────────────────────────

  /**
   * Get Cloudflare bindings for this tenant
   */
  getCloudflareBindings(): CloudflareBindings | undefined {
    return getCloudflareBindings(this.kernelConfig.tenant_id);
  }

  /**
   * Get Neon config for this tenant
   */
  getNeonConfig(): NeonConfig | undefined {
    return getNeonConfig(this.kernelConfig.tenant_id);
  }

  /**
   * Get Agent Memory config for this tenant
   */
  getAgentMemoryConfig(): AgentMemoryConfig | undefined {
    return getAgentMemoryConfig(this.kernelConfig.tenant_id);
  }

  /**
   * Get Gateway config for this tenant
   */
  getGatewayConfig(): GatewayConfig | undefined {
    return getGatewayConfig(this.kernelConfig.tenant_id);
  }

  /**
   * Get Spine config for this tenant
   */
  getSpineConfig(): SpineConfig | undefined {
    return getSpineConfig(this.kernelConfig.tenant_id);
  }

  /**
   * Get MCP pool config for this tenant
   * Development → dev MCP pool
   * Customer Zero → production MCP pool
   */
  getMCPConfig() {
    return {
      tenant_id: this.config.tenant_id,
      project_id: this.config.project_id,
      profile: this.config.profile,
      pool: this.config.mcp_pool,
      cloudflare: this.config.cloudflare,
      neon: this.config.neon,
      agent_memory: this.config.agent_memory,
      gateway: this.config.gateway,
      spine: this.config.spine,
    };
  }

  /**
   * Get tenant spine schema (business context-driven)
   * Development → generic dev schema with dev details as first-class
   * Customer Zero → production schema with business context
   */
  getTenantSchema(): TenantSpineSchema | undefined {
    return getTenantSpineSchema(this.kernelConfig.tenant_id);
  }

  /**
   * Get business context for this tenant
   */
  getBusinessContext(): BusinessContext | undefined {
    const schema = this.getTenantSchema();
    return schema?.business_context;
  }

  /**
   * Get business KPIs for this tenant
   */
  getBusinessKPIs(): BusinessKPIs | undefined {
    const schema = this.getTenantSchema();
    if (!schema) return undefined;

    const kpis: BusinessKPIs = {};
    for (const kpi of schema.business_context.kpis) {
      kpis[kpi] = 0; // Default value, would be populated from D1 in production
    }
    return kpis;
  }
}

// ─── Factory ───────────────────────────────────────────────────────────────

export function createKernelConnector(config: KernelConnectorConfig): KernelConnector {
  return new KernelConnector(config);
}

export default createKernelConnector;
