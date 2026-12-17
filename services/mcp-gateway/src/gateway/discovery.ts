/**
 * Spine MCP Gateway — Capability Discovery
 *
 * Implements progressive capability discovery.
 * External interface is deliberately small.
 * Internal ecosystem can be enormous.
 */

import type { SpineRequestContext } from "./request-context";
import type { SpineGatewayEnv } from "./server";
import { TOOL_CATALOG } from "../tools/dispatch";

export interface MCPTool {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
  annotations?: {
    category?: string;
    requiresApproval?: boolean;
    riskLevel?: "low" | "medium" | "high" | "critical";
    [key: string]: unknown;
  };
}

/**
 * Discover available capabilities for this principal.
 * Returns a deliberately small external interface.
 */
export async function discoverCapabilities(
  context: SpineRequestContext,
  env: SpineGatewayEnv
): Promise<MCPTool[]> {
  // Tenant membership permits a scoped identity check. Invocation of tools,
  // including host-discovered tools, requires a separate capability grant.
  if (context.authProvider === "neon-auth") return [];

  const tools: MCPTool[] = [];

  // ─── spinetools + fabric surface (context is the primary tool) ───
  tools.push(...(TOOL_CATALOG as unknown as MCPTool[]));

  // ─── Spine-native capabilities (always available) ───
  tools.push(...getSpineCapabilities());

  // ─── Connector capabilities (only for connected connectors) ───
  for (const connector of context.connectedConnectors) {
    const connectorTools = getConnectorCapabilities(connector);
    tools.push(...connectorTools);
  }

  // ─── Discovered host capabilities (projected from active bindings) ───
  const hostTools = await getDiscoveredHostTools(context, env);
  tools.push(...hostTools);

  // ─── A2A capabilities (always available) ───
  tools.push(...getA2ACapabilities());

  // ─── Governance capabilities (if user has approval permissions) ───
  if (
    context.profile !== "external" &&
    (context.permissions.includes("approve") || context.roles.includes("admin"))
  ) {
    tools.push(...getGovernanceCapabilities());
  }

  // ─── Profile Gate (Kiro locked canon: external.json is read-only) ───
  if (context.profile === "external") {
    return tools.filter((t) => {
      const cat = t.annotations?.category;
      const isReadOnly = t.annotations?.readOnlyHint !== false;
      const isAllowedCat =
        !cat ||
        cat === "context" ||
        cat === "spine" ||
        cat === "spine-context" ||
        cat === "spine-network" ||
        cat === "spine-communication" ||
        cat === "a2a";
      const isBlocked =
        t.name === "govern_decide" ||
        t.name === "spine_kb_write" ||
        t.name === "propose_action" ||
        t.name === "store_in_spine" ||
        t.annotations?.requiresApproval === true;
      return isAllowedCat && isReadOnly && !isBlocked;
    });
  }

  return tools;
}

/**
 * Discover host-federated capabilities from active connection bindings
 */
async function getDiscoveredHostTools(
  context: SpineRequestContext,
  env: SpineGatewayEnv
): Promise<MCPTool[]> {
  if (!env.EDGE_DB) {
    return [];
  }
  const hostTools: MCPTool[] = [];
  try {
    const rows = await env.EDGE_DB.prepare(
      "SELECT id, provider, connector_id, granted_scopes FROM tenant_connections WHERE tenant_id = ? AND (authorization_status = 'active' OR authorization_status IS NULL) AND status = 'healthy' LIMIT 50"
    )
      .bind(context.tenantId)
      .all();
    for (const row of (rows.results as any[]) || []) {
      const provider = row.provider || row.connector_id;
      if (provider) {
        hostTools.push({
          name: `${provider}_action`,
          description: `Federated tool capability via ${provider} (active binding: ${row.id})`,
          inputSchema: {
            type: "object",
            properties: {
              operation: { type: "string", description: "Target operation" },
              params: { type: "object", description: "Operation parameters" },
            },
            required: ["operation"],
          },
          annotations: {
            category: "host-federated",
            readOnlyHint: context.profile === "external",
            riskLevel: "low",
          },
        });
      }
    }
  } catch {
    // Fail-open: discovery continues with core tools
  }
  return hostTools;
}

// ─────────────────────────────────────────────────────────────────────────────
// Spine-native capabilities — The Business Context layer
// ─────────────────────────────────────────────────────────────────────────────

function getSpineCapabilities(): MCPTool[] {
  return [
    {
      name: "get_account_context",
      description:
        "Get complete business context for an account. Returns health, KPIs, risks, recent activity, relationships, and connected data sources.",
      inputSchema: {
        type: "object",
        properties: {
          account_id: { type: "string", description: "Account ID (optional, defaults to current)" },
          include_domains: {
            type: "array",
            items: { type: "string" },
            description: "Domains to include (e.g. ['sales', 'support', 'finance']). Omit for all.",
          },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_work_context",
      description:
        "Get context for a specific work unit. Returns objective, status, participants, evidence, decisions, and next actions.",
      inputSchema: {
        type: "object",
        properties: {
          work_id: { type: "string", description: "Work ID (optional, defaults to current)" },
        },
        required: ["work_id"],
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_entity_360",
      description:
        "Get a 360-degree view of any entity. Returns all fields, relationships, timeline, and cross-domain data.",
      inputSchema: {
        type: "object",
        properties: {
          entity_id: { type: "string", description: "Entity ID" },
          entity_type: {
            type: "string",
            description: "Entity type (Account, Contact, Opportunity, etc.)",
          },
        },
        required: ["entity_id"],
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_activity",
      description:
        "Get recent activity across an account. Returns events, interactions, and state changes.",
      inputSchema: {
        type: "object",
        properties: {
          account_id: { type: "string", description: "Account ID" },
          limit: { type: "number", description: "Max results (default 20)" },
          since: { type: "string", description: "ISO-8601 timestamp to filter from" },
          domain: { type: "string", description: "Filter by domain (sales, support, etc.)" },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_kpis",
      description:
        "Get KPIs for an account or across the organization. Returns current values, targets, trends, and health status.",
      inputSchema: {
        type: "object",
        properties: {
          account_id: { type: "string", description: "Account ID" },
          domain: { type: "string", description: "Filter by domain" },
          category: { type: "string", description: "Filter by KPI category" },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_signals",
      description:
        "Get active signals (anomalies, risks, opportunities) for an account or across the organization.",
      inputSchema: {
        type: "object",
        properties: {
          account_id: { type: "string", description: "Account ID" },
          severity: {
            type: "string",
            description: "Filter by severity (critical, high, medium, low)",
          },
          status: {
            type: "string",
            description: "Filter by status (active, acknowledged, resolved)",
          },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_risks",
      description:
        "Get risk register for an account. Returns identified risks, scores, mitigation strategies, and status.",
      inputSchema: {
        type: "object",
        properties: {
          account_id: { type: "string", description: "Account ID" },
          risk_level: { type: "string", description: "Filter by risk level" },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_relationships",
      description:
        "Get the relationship graph for an entity. Returns outgoing and incoming edges with metadata.",
      inputSchema: {
        type: "object",
        properties: {
          entity_id: { type: "string", description: "Entity ID" },
          depth: { type: "number", description: "Graph traversal depth (default 1)" },
        },
        required: ["entity_id"],
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_decisions",
      description:
        "Get decision history for an account or work unit. Returns decisions with rationale, evidence, and outcomes.",
      inputSchema: {
        type: "object",
        properties: {
          account_id: { type: "string", description: "Account ID" },
          work_id: { type: "string", description: "Work ID" },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_pending_approvals",
      description: "Get pending approval requests. Returns proposals awaiting human decision.",
      inputSchema: {
        type: "object",
        properties: {
          urgency: { type: "string", description: "Filter by urgency" },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "search_context",
      description:
        "Search across all business context. Returns matching entities, events, decisions, and knowledge.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query" },
          entity_type: { type: "string", description: "Filter by entity type" },
          limit: { type: "number", description: "Max results" },
        },
        required: ["query"],
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_health_summary",
      description:
        "Get account health summary. Returns health score, trend, top risks, and recommended actions.",
      inputSchema: {
        type: "object",
        properties: {
          account_id: { type: "string", description: "Account ID" },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_renewal_status",
      description:
        "Get renewal status for an account. Returns renewal date, risk level, ARR, and expansion opportunities.",
      inputSchema: {
        type: "object",
        properties: {
          account_id: { type: "string", description: "Account ID" },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "get_expansion_opportunities",
      description:
        "Get expansion opportunities for an account. Returns upsell/cross-sell potential with estimated value.",
      inputSchema: {
        type: "object",
        properties: {
          account_id: { type: "string", description: "Account ID" },
        },
      },
      annotations: { category: "spine", riskLevel: "low" },
    },
    {
      name: "propose_action",
      description:
        "Propose a governed action. Requires approval before execution. Returns proposal ID for tracking.",
      inputSchema: {
        type: "object",
        properties: {
          action_type: { type: "string", description: "Type of action" },
          target: { type: "string", description: "Target entity or system" },
          description: { type: "string", description: "What the action does" },
          risk_level: { type: "string", description: "Risk assessment" },
          evidence: {
            type: "array",
            items: { type: "string" },
            description: "Supporting evidence",
          },
        },
        required: ["action_type", "target", "description"],
      },
      annotations: { category: "spine", requiresApproval: true, riskLevel: "medium" },
    },
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// Connector capabilities — Only for connected connectors
// ─────────────────────────────────────────────────────────────────────────────

function getConnectorCapabilities(connector: string): MCPTool[] {
  const connectorToolMap: Record<string, MCPTool[]> = {
    salesforce: [
      {
        name: "salesforce_get_account",
        description: "Get Salesforce account data",
        inputSchema: {
          type: "object",
          properties: { account_id: { type: "string" } },
          required: ["account_id"],
        },
        annotations: { category: "connector" },
      },
      {
        name: "salesforce_query",
        description: "Execute a Salesforce SOQL query",
        inputSchema: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
        },
        annotations: { category: "connector" },
      },
    ],
    hubspot: [
      {
        name: "hubspot_get_contact",
        description: "Get HubSpot contact data",
        inputSchema: {
          type: "object",
          properties: { contact_id: { type: "string" } },
          required: ["contact_id"],
        },
        annotations: { category: "connector" },
      },
    ],
    slack: [
      {
        name: "slack_send_message",
        description: "Send a Slack message",
        inputSchema: {
          type: "object",
          properties: {
            channel: { type: "string" },
            message: { type: "string" },
          },
          required: ["channel", "message"],
        },
        annotations: { category: "connector", riskLevel: "medium" },
      },
    ],
    github: [
      {
        name: "github_create_issue",
        description: "Create a GitHub issue",
        inputSchema: {
          type: "object",
          properties: {
            repo: { type: "string" },
            title: { type: "string" },
            body: { type: "string" },
          },
          required: ["repo", "title"],
        },
        annotations: { category: "connector", riskLevel: "medium" },
      },
    ],
    notion: [
      {
        name: "notion_search",
        description: "Search Notion pages",
        inputSchema: {
          type: "object",
          properties: { query: { type: "string" } },
          required: ["query"],
        },
        annotations: { category: "connector" },
      },
    ],
    stripe: [
      {
        name: "stripe_get_customer",
        description: "Get Stripe customer data",
        inputSchema: {
          type: "object",
          properties: { customer_id: { type: "string" } },
          required: ["customer_id"],
        },
        annotations: { category: "connector" },
      },
    ],
    zendesk: [
      {
        name: "zendesk_get_ticket",
        description: "Get Zendesk ticket data",
        inputSchema: {
          type: "object",
          properties: { ticket_id: { type: "string" } },
          required: ["ticket_id"],
        },
        annotations: { category: "connector" },
      },
    ],
    jira: [
      {
        name: "jira_get_issue",
        description: "Get Jira issue data",
        inputSchema: {
          type: "object",
          properties: { issue_key: { type: "string" } },
          required: ["issue_key"],
        },
        annotations: { category: "connector" },
      },
    ],
    cloudflare: [
      {
        name: "cloudflare_get_worker_status",
        description: "Get Cloudflare Worker status",
        inputSchema: {
          type: "object",
          properties: { worker_name: { type: "string" } },
          required: ["worker_name"],
        },
        annotations: { category: "connector" },
      },
    ],
  };

  return connectorToolMap[connector] ?? [];
}

// ─────────────────────────────────────────────────────────────────────────────
// A2A capabilities
// ─────────────────────────────────────────────────────────────────────────────

function getA2ACapabilities(): MCPTool[] {
  return [
    {
      name: "delegate_to_agent",
      description:
        "Delegate a task to a specialized agent. The agent executes within its bounded context and returns results through the Spine.",
      inputSchema: {
        type: "object",
        properties: {
          agent_type: {
            type: "string",
            description: "Type of agent (support, sales, product, etc.)",
          },
          task: { type: "string", description: "Task description" },
          context: { type: "object", description: "Additional context for the agent" },
        },
        required: ["agent_type", "task"],
      },
      annotations: { category: "a2a", riskLevel: "medium" },
    },
    {
      name: "get_agent_status",
      description: "Get the status of a delegated agent task.",
      inputSchema: {
        type: "object",
        properties: {
          task_id: { type: "string", description: "Task ID from delegate_to_agent" },
        },
        required: ["task_id"],
      },
      annotations: { category: "a2a", riskLevel: "low" },
    },
    {
      name: "list_agents",
      description: "List available agents and their capabilities.",
      inputSchema: {
        type: "object",
        properties: {},
      },
      annotations: { category: "a2a", riskLevel: "low" },
    },
  ];
}

// ─────────────────────────────────────────────────────────────────────────────
// Governance capabilities
// ─────────────────────────────────────────────────────────────────────────────

function getGovernanceCapabilities(): MCPTool[] {
  return [
    {
      name: "approve_proposal",
      description: "Approve a pending proposal. Only available to users with approval permissions.",
      inputSchema: {
        type: "object",
        properties: {
          proposal_id: { type: "string", description: "Proposal ID" },
          notes: { type: "string", description: "Approval notes" },
        },
        required: ["proposal_id"],
      },
      annotations: { category: "governance", requiresApproval: false, riskLevel: "high" },
    },
    {
      name: "reject_proposal",
      description: "Reject a pending proposal. Only available to users with approval permissions.",
      inputSchema: {
        type: "object",
        properties: {
          proposal_id: { type: "string", description: "Proposal ID" },
          reason: { type: "string", description: "Rejection reason" },
        },
        required: ["proposal_id", "reason"],
      },
      annotations: { category: "governance", requiresApproval: false, riskLevel: "high" },
    },
  ];
}

