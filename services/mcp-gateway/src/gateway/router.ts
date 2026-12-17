/**
 * Spine MCP Gateway — Capability Router
 *
 * Routes tool calls to the appropriate capability layer:
 * 1. Spine-native capabilities (business context)
 * 2. Connector capabilities (internal adapters)
 * 3. A2A capabilities (agent-to-agent)
 *
 * Every route goes through policy enforcement before execution.
 */

import type { SpineRequestContext } from "./request-context";
import type { SpineGatewayEnv } from "./server";
import { DISPATCHED_TOOLS, dispatchTool } from "../tools/dispatch";

export interface CapabilityResult {
  success: boolean;
  data?: unknown;
  error?: string;
  metadata?: {
    source: string;
    duration_ms: number;
    cached: boolean;
  };
}

/**
 * Route a tool call to the appropriate capability handler.
 */
export async function routeCapability(
  toolName: string,
  args: Record<string, unknown>,
  context: SpineRequestContext,
  env: SpineGatewayEnv
): Promise<CapabilityResult> {
  const startTime = Date.now();

  // spinetools + fabric surface — real services via service bindings.
  // spine_context is the primary tool (canonical ActiveContextBundle).
  if (DISPATCHED_TOOLS.has(toolName)) {
    // Governed writes are gated at call time, not just at discovery time.
    if (
      toolName === "govern_decide" &&
      !(
        context.roles.includes("admin") ||
        context.permissions.includes("approve") ||
        context.permissions.includes("*")
      )
    ) {
      return {
        success: false,
        error: "Permission denied: approval authority required",
        metadata: { source: "govern", duration_ms: Date.now() - startTime, cached: false },
      };
    }
    const result = await dispatchTool(toolName, args, context, env);
    return {
      success: !result.error,
      data: result,
      error: typeof result.error === "string" ? result.error : undefined,
      metadata: { source: "tools", duration_ms: Date.now() - startTime, cached: false },
    };
  }

  // Determine capability layer
  const layer = classifyCapability(toolName);

  // Governance actions are gated at call time, not just at discovery time
  if (layer === "governance") {
    const canApprove =
      context.roles.includes("admin") ||
      context.permissions.includes("approve") ||
      context.permissions.includes("*");
    if (!canApprove) {
      return {
        success: false,
        error: "Permission denied: approval authority required",
        metadata: { source: "govern", duration_ms: Date.now() - startTime, cached: false },
      };
    }
    return await routeGovernanceCapability(toolName, args, context, env, startTime);
  }

  switch (layer) {
    case "spine":
      return await routeSpineCapability(toolName, args, context, env, startTime);

    case "connector":
      return await routeConnectorCapability(toolName, args, context, env, startTime);

    case "a2a":
      return await routeA2ACapability(toolName, args, context, env, startTime);

    default:
      return {
        success: false,
        error: `Unknown capability: ${toolName}`,
      };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Capability classification
// ─────────────────────────────────────────────────────────────────────────────

type CapabilityLayer = "spine" | "connector" | "a2a" | "governance";

/**
 * Classify a tool name into its capability layer.
 */
function classifyCapability(toolName: string): CapabilityLayer {
  // Governance capabilities (must be checked before the connector fallthrough)
  const governanceCapabilities = ["approve_proposal", "reject_proposal"];

  if (governanceCapabilities.includes(toolName)) {
    return "governance";
  }

  // Spine-native capabilities (business context)
  const spineCapabilities = [
    "get_account_context",
    "get_work_context",
    "get_entity_360",
    "get_activity",
    "get_decisions",
    "get_kpis",
    "get_signals",
    "get_pending_approvals",
    "get_relationships",
    "get_risks",
    "search_context",
    "propose_action",
    "get_health_summary",
    "get_renewal_status",
    "get_expansion_opportunities",
  ];

  if (spineCapabilities.includes(toolName)) {
    return "spine";
  }

  // A2A capabilities
  const a2aCapabilities = [
    "delegate_to_agent",
    "request_agent_action",
    "get_agent_status",
    "list_agents",
  ];

  if (a2aCapabilities.includes(toolName)) {
    return "a2a";
  }

  // Everything else routes to connector capabilities
  return "connector";
}

// ─────────────────────────────────────────────────────────────────────────────
// Spine-native capabilities
// ─────────────────────────────────────────────────────────────────────────────

async function routeSpineCapability(
  toolName: string,
  args: Record<string, unknown>,
  context: SpineRequestContext,
  env: SpineGatewayEnv,
  startTime: number
): Promise<CapabilityResult> {
  if (!env.SPINE) {
    return {
      success: false,
      error: "Spine service not deployed yet. Deploy spineworkspace-spine Worker first.",
      metadata: { source: "spine", duration_ms: Date.now() - startTime, cached: false },
    };
  }

  // Enforce domain scoping when the caller specified a domain filter
  const domain = args.domain as string | undefined;
  if (domain && !context.allowedDomains.includes("*") && !context.allowedDomains.includes(domain)) {
    return {
      success: false,
      error: `Permission denied: domain ${domain} is not in the allowed set`,
      metadata: { source: "spine", duration_ms: Date.now() - startTime, cached: false },
    };
  }

  // Build Spine service request
  const spineUrl = buildSpineUrl(toolName, args, env);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "x-tenant-id": context.tenantId,
    "x-user-id": context.userId,
    "x-request-id": context.requestId,
  };

  if (context.accountId) {
    headers["x-account-id"] = context.accountId;
  }

  try {
    const response = await env.SPINE.fetch(
      new Request(spineUrl, {
        method: "GET",
        headers,
      })
    );

    if (!response.ok) {
      const errorBody = await response.text();
      return {
        success: false,
        error: `Spine returned ${response.status}: ${errorBody}`,
        metadata: {
          source: "spine",
          duration_ms: Date.now() - startTime,
          cached: false,
        },
      };
    }

    const data = await response.json();
    return {
      success: true,
      data,
      metadata: {
        source: "spine",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: `Spine request failed: ${err}`,
      metadata: {
        source: "spine",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  }
}

function buildSpineUrl(
  toolName: string,
  args: Record<string, unknown>,
  env: SpineGatewayEnv
): string {
  const baseUrl = env.SPINE_URL ?? "http://spine";

  switch (toolName) {
    case "get_account_context":
      return `${baseUrl}/api/v1/spine/accounts/${args.account_id ?? "current"}/context`;
    case "get_work_context":
      return `${baseUrl}/api/v1/spine/work/${args.work_id ?? "current"}/context`;
    case "get_entity_360":
      return `${baseUrl}/api/v1/spine/entities/${args.entity_id}/360`;
    case "get_activity":
      return `${baseUrl}/api/v1/spine/accounts/${args.account_id ?? "current"}/activity?limit=${args.limit ?? 20}`;
    case "get_decisions":
      return `${baseUrl}/api/v1/spine/accounts/${args.account_id ?? "current"}/decisions`;
    case "get_kpis":
      return `${baseUrl}/api/v1/spine/accounts/${args.account_id ?? "current"}/kpis`;
    case "get_signals":
      return `${baseUrl}/api/v1/spine/accounts/${args.account_id ?? "current"}/signals`;
    case "get_pending_approvals":
      return `${baseUrl}/api/v1/spine/approvals/pending`;
    case "get_relationships":
      return `${baseUrl}/api/v1/spine/entities/${args.entity_id}/relationships`;
    case "get_risks":
      return `${baseUrl}/api/v1/spine/accounts/${args.account_id ?? "current"}/risks`;
    case "search_context":
      return `${baseUrl}/api/v1/spine/search?q=${encodeURIComponent(String(args.query ?? ""))}`;
    case "get_health_summary":
      return `${baseUrl}/api/v1/spine/accounts/${args.account_id ?? "current"}/health`;
    case "get_renewal_status":
      return `${baseUrl}/api/v1/spine/accounts/${args.account_id ?? "current"}/renewals`;
    case "get_expansion_opportunities":
      return `${baseUrl}/api/v1/spine/accounts/${args.account_id ?? "current"}/expansion`;
    default:
      return `${baseUrl}/api/v1/spine/tools/${toolName}`;
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Connector capabilities
// ─────────────────────────────────────────────────────────────────────────────

async function routeConnectorCapability(
  toolName: string,
  args: Record<string, unknown>,
  context: SpineRequestContext,
  env: SpineGatewayEnv,
  startTime: number
): Promise<CapabilityResult> {
  // Enforce connector permissions, then check connected state
  const connectorId = extractConnectorFromTool(toolName);
  if (
    connectorId &&
    !context.allowedConnectors.includes("*") &&
    !context.allowedConnectors.includes(connectorId)
  ) {
    return {
      success: false,
      error: `Permission denied: connector ${connectorId} is not in the allowed set`,
      metadata: {
        source: "gateway",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  }
  if (connectorId && !context.connectedConnectors.includes(connectorId)) {
    return {
      success: false,
      error: `Connector ${connectorId} is not connected. Connect through Spine first.`,
      metadata: {
        source: "gateway",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  }

  // Forward to connector service
  if (!env.CONNECTOR) {
    return {
      success: false,
      error: "Connector service not deployed yet. Deploy spineworkspace-connector Worker first.",
      metadata: { source: "connector", duration_ms: Date.now() - startTime, cached: false },
    };
  }

  try {
    const connectorUrl = `${env.SPINE_URL ?? "http://spine"}/api/v1/connector/invoke`;
    const response = await env.CONNECTOR.fetch(
      new Request(connectorUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-tenant-id": context.tenantId,
          "x-user-id": context.userId,
          "x-request-id": context.requestId,
        },
        body: JSON.stringify({
          tool: toolName,
          arguments: args,
          account_id: context.accountId,
        }),
      })
    );

    if (!response.ok) {
      const errorBody = await response.text();
      return {
        success: false,
        error: `Connector returned ${response.status}: ${errorBody}`,
        metadata: {
          source: "connector",
          duration_ms: Date.now() - startTime,
          cached: false,
        },
      };
    }

    const data = await response.json();
    return {
      success: true,
      data,
      metadata: {
        source: "connector",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: `Connector request failed: ${err}`,
      metadata: {
        source: "connector",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  }
}

function extractConnectorFromTool(toolName: string): string | null {
  // Tool names like "salesforce_get_account" → "salesforce"
  const parts = toolName.split("_");
  if (parts.length >= 2) {
    return parts[0];
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Governance capabilities
// ─────────────────────────────────────────────────────────────────────────────

async function routeGovernanceCapability(
  toolName: string,
  args: Record<string, unknown>,
  context: SpineRequestContext,
  env: SpineGatewayEnv,
  startTime: number
): Promise<CapabilityResult> {
  if (!env.GOVERN) {
    return {
      success: false,
      error: "Govern service not deployed yet. Deploy spineworkspace-govern Worker first.",
      metadata: { source: "govern", duration_ms: Date.now() - startTime, cached: false },
    };
  }

  const decision = toolName === "approve_proposal" ? "approve" : "reject";

  try {
    const governUrl = `${env.SPINE_URL ?? "http://spine"}/api/v1/govern/proposals/${decision}`;
    const response = await env.GOVERN.fetch(
      new Request(governUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-tenant-id": context.tenantId,
          "x-user-id": context.userId,
          "x-request-id": context.requestId,
        },
        body: JSON.stringify({
          proposal_id: args.proposal_id,
          decision,
          notes: args.notes,
          reason: args.reason,
          decided_by: context.userId,
        }),
      })
    );

    if (!response.ok) {
      const errorBody = await response.text();
      return {
        success: false,
        error: `Govern returned ${response.status}: ${errorBody}`,
        metadata: {
          source: "govern",
          duration_ms: Date.now() - startTime,
          cached: false,
        },
      };
    }

    const data = await response.json();
    return {
      success: true,
      data,
      metadata: {
        source: "govern",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: `Govern request failed: ${err}`,
      metadata: {
        source: "govern",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// A2A capabilities
// ─────────────────────────────────────────────────────────────────────────────

async function routeA2ACapability(
  toolName: string,
  args: Record<string, unknown>,
  context: SpineRequestContext,
  env: SpineGatewayEnv,
  startTime: number
): Promise<CapabilityResult> {
  // Route through Hermes for agent-to-agent communication
  if (!env.HERMES) {
    return {
      success: false,
      error: "Hermes service not deployed yet. Deploy spineworkspace-hermes Worker first.",
      metadata: { source: "hermes", duration_ms: Date.now() - startTime, cached: false },
    };
  }

  try {
    const hermesUrl = `${env.SPINE_URL ?? "http://spine"}/api/v1/hermes/dispatch`;
    const response = await env.HERMES.fetch(
      new Request(hermesUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-tenant-id": context.tenantId,
          "x-user-id": context.userId,
          "x-request-id": context.requestId,
        },
        body: JSON.stringify({
          action: toolName,
          arguments: args,
          account_id: context.accountId,
          work_id: context.workId,
        }),
      })
    );

    if (!response.ok) {
      const errorBody = await response.text();
      return {
        success: false,
        error: `Hermes returned ${response.status}: ${errorBody}`,
        metadata: {
          source: "hermes",
          duration_ms: Date.now() - startTime,
          cached: false,
        },
      };
    }

    const data = await response.json();
    return {
      success: true,
      data,
      metadata: {
        source: "hermes",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  } catch (err) {
    return {
      success: false,
      error: `Hermes request failed: ${err}`,
      metadata: {
        source: "hermes",
        duration_ms: Date.now() - startTime,
        cached: false,
      },
    };
  }
}
