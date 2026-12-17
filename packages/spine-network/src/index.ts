/**
 * iw-spine-network
 *
 * SpineWorkspace Spine MCP Server — connects any AI tool (Cursor, Windsurf,
 * Claude, ChatGPT, MCP Directory) to the full IW ecosystem through the Spine.
 *
 * This package routes ALL requests through the Gateway — never direct DB.
 * External AI tools get read access to connected data, entity queries,
 * and governed action proposals.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  ListTasksRequestSchema,
  GetTaskRequestSchema,
  Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { z } from "zod";

// ─── Protocol & Specification ──────────────────────────────────────────────

export const SUPPORTED_PROTOCOL_SPECIFICATIONS = [
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2024-11-05",
] as const;

export type ProtocolSpecification = (typeof SUPPORTED_PROTOCOL_SPECIFICATIONS)[number];

// ─── Configuration ─────────────────────────────────────────────────────────

const ConfigSchema = z.object({
  /** Gateway base URL — all Spine operations route through here */
  gatewayUrl: z.string().default("https://gateway.spineworkspace.com"),
  /** Session bearer for the signed-in account. The gateway resolves the tenant. */
  apiKey: z.string().optional(),
  /** Optional tenant already resolved by the gateway. The CLI does not set this. */
  tenantId: z.string().optional(),
  /** Optional flag to enable candidate ACIE RAG intelligence tools alongside ratified 29 tools */
  enableAcieRagTools: z.boolean().default(false),
  /** MCP server name reported in initialize response */
  serverName: z.string().default("spineworkspace-network"),
  /** Target protocol specification (defaults to 2026-07-28) */
  protocolSpecification: z.enum(SUPPORTED_PROTOCOL_SPECIFICATIONS).default("2026-07-28"),
});

type Config = z.infer<typeof ConfigSchema>;

// ─── Gateway Client ────────────────────────────────────────────────────────

async function gatewayFetch(
  config: Config,
  path: string,
  options: RequestInit = {}
): Promise<unknown> {
  const url = `${config.gatewayUrl}${path}`;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options.headers as Record<string, string>),
  };

  if (config.apiKey) {
    headers["Authorization"] = `Bearer ${config.apiKey}`;
  }
  if (config.tenantId) {
    headers["X-Tenant-ID"] = config.tenantId;
  }

  const response = await fetch(url, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`Gateway error ${response.status}: ${text}`);
  }

  return response.json();
}

// ─── Tool Definitions ──────────────────────────────────────────────────────

const TOOL_DEFINITIONS: Tool[] = [
  {
    name: "get_my_continuity",
    description:
      "Get the governed continuity and permitted business context relevant to the authenticated actor's work.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_active_context",
    description: "Get the authenticated actor's latest active work context.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_my_focus",
    description: "Get the current work, entity, or view in focus for the authenticated actor.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_context",
    description: "Get an authorized canonical context by entity reference.",
    inputSchema: {
      type: "object",
      properties: { context_type: { type: "string" }, context_id: { type: "string" } },
      required: ["context_type", "context_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_changes",
    description: "Get material changes related to the active or referenced work context.",
    inputSchema: {
      type: "object",
      properties: {
        context_id: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_related",
    description: "Get authorized relationships for a referenced canonical context.",
    inputSchema: {
      type: "object",
      properties: { context_type: { type: "string" }, context_id: { type: "string" } },
      required: ["context_type", "context_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_history",
    description: "Get governed continuity history for the active work context.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_commitments",
    description: "Get open commitments in the authenticated actor's permitted continuity.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_decisions",
    description: "Get relevant prior decisions in the authenticated actor's permitted continuity.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_permitted_memory",
    description:
      "Read approved organizational memory or the authenticated participant's personal memory. Scope labels remain distinct; pending review and other participants' working memory are excluded.",
    inputSchema: { type: "object", properties: {
      scope: { type: "string", enum: ["org", "personal", "all"], description: "Defaults to both permitted scopes. Personal always means the authenticated participant." },
      category: { type: "string", maxLength: 120 },
    }, additionalProperties: false },
  },
  {
    name: "get_relevant_knowledge",
    description: "Retrieve relevant governed knowledge for a question or active work context.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 20 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "ask_twin",
    description:
      "Open an explicit Twin inquiry that inherits permitted work and business context. This does not grant execution authority.",
    inputSchema: {
      type: "object",
      properties: { question: { type: "string" } },
      required: ["question"],
      additionalProperties: false,
    },
  },
  {
    name: "assign_twin",
    description:
      "Request a reviewable preparation artifact grounded in permitted work and business context; Twin never executes the assignment directly.",
    inputSchema: {
      type: "object",
      properties: { objective: { type: "string" } },
      required: ["objective"],
      additionalProperties: false,
    },
  },
  {
    name: "get_prepared_work",
    description: "List reviewable prepared work available to the authenticated actor.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "get_available_actions",
    description: "List currently addressable, governed actions for the active context.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "prepare_action",
    description: "Prepare a proposed action for governance; it does not perform the action.",
    inputSchema: {
      type: "object",
      properties: {
        capability_id: { type: "string", minLength: 1 },
        intent: { type: "string", minLength: 1, maxLength: 4000 },
        input: { type: "object", additionalProperties: true },
      },
      required: ["capability_id", "intent"],
      additionalProperties: false,
    },
  },
  {
    name: "get_action_plan",
    description: "Get an immutable, reviewable plan or proposal by reference.",
    inputSchema: {
      type: "object",
      properties: { execution_plan_ref: { type: "string" } },
      required: ["execution_plan_ref"],
      additionalProperties: false,
    },
  },
  {
    name: "approve_action",
    description:
      "Approve a governed action plan when the authenticated actor has approval authority.",
    inputSchema: {
      type: "object",
      properties: { execution_plan_ref: { type: "string" }, review_notes: { type: "string" } },
      required: ["execution_plan_ref"],
      additionalProperties: false,
    },
  },
  {
    name: "store_in_spine",
    description:
      "Submit consented source records for workspace review. Gmail records require source_plane=host, host=grok, provider=gmail, provider_object_id as the Gmail message id, observed_at, and observation.consent=true plus thread_id, subject and participants. Do not send tokens or mailbox credentials. A queued receipt is not canonical business data.",
    inputSchema: {
      type: "object",
      properties: {
        content_type: {
          type: "string",
          enum: [
            "decision",
            "commitment",
            "insight",
            "risk",
            "solution",
            "preference",
            "relationship",
            "context",
            "pattern",
            "error_resolution",
            "skill_update",
            "external_signal",
          ],
        },
        title: { type: "string" },
        body: { type: "string" },
        target_layer: { type: "string", enum: ["personal", "organisational", "entity"] },
        target_entity_type: { type: "string" },
        target_entity_id: { type: "string" },
        source_plane: { type: "string", enum: ["host", "agent", "twin"] },
      host: { type: "string", maxLength: 120, description: "Reported host label; verified identity is resolved by the server." },
      provider: { type: "string", pattern: "^[a-z0-9][a-z0-9_-]{0,119}$" },
      provider_object_type: { type: "string", maxLength: 120 },
      provider_object_id: { type: "string", minLength: 1, maxLength: 500 },
      capability_id: { type: "string", maxLength: 160 },
      observed_at: { type: "string", format: "date-time" },
      observation: { type: "object", additionalProperties: true, description: "Source observation for governed review. Never include credentials." },
      evidence_refs: { type: "array", items: { type: "string" } },
      },
      required: ["content_type", "title", "body"],
      additionalProperties: false,
    },
  },
  {
    name: "get_goals",
    description:
      "Get the organization's current goals, objectives, and priorities from the Business Context Spine.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 50 } },
      additionalProperties: false,
    },
  },
  {
    name: "get_kpis",
    description:
      "Get current KPIs, targets, and business impact metrics from the Business Context Spine.",
    inputSchema: {
      type: "object",
      properties: { limit: { type: "integer", minimum: 1, maximum: 50 } },
      additionalProperties: false,
    },
  },
  {
    name: "get_signals",
    description:
      "Get active signals, risks, and deviations requiring attention from the Business Context Spine.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["all", "active", "resolved", "acknowledged"] },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_work",
    description:
      "Get Work items — the primary coordination unit — from the Business Context Spine.",
    inputSchema: {
      type: "object",
      properties: {
        status: { type: "string", enum: ["all", "active", "blocked", "resolved"] },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_evidence",
    description:
      "Get evidence and verification records supporting the current Business Context.",
    inputSchema: {
      type: "object",
      properties: {
        entity_id: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_business_context",
    description:
      "Get the full Business Context bundle — org profile, goals, KPIs, priorities, departments, products, active work, and live signals — in one governed read.",
    inputSchema: {
      type: "object",
      properties: { limit_per_class: { type: "integer", minimum: 1, maximum: 50 } },
      additionalProperties: false,
    },
  },
  {
    name: "get_context_continuity",
    description:
      "Get context continuity for the actor's work context: the original context snapshot, materialized changes since, and what matters most right now — the baseline → delta → salience triad.",
    inputSchema: {
      type: "object",
      properties: {
        since: {
          type: "string",
          description: "ISO timestamp; changes after this are reported (default: last 24h)",
        },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_entity_detail",
    description:
      "Get the full attribute/property map for a canonical entity plus its relationship edges and provenance — deeper than get_related.",
    inputSchema: {
      type: "object",
      properties: { entity_id: { type: "string" } },
      required: ["entity_id"],
      additionalProperties: false,
    },
  },
  {
    name: "get_change_impact",
    description:
      "Get the governed impact assessment for a change or entity: the key effect, affected entities/KPIs/work, direction (positive | negative | neutral), magnitude when assessed, and evidence references.",
    inputSchema: {
      type: "object",
      properties: {
        entity_id: { type: "string", description: "Entity or change id to assess" },
        change_id: { type: "string" },
      },
      additionalProperties: false,
    },
  },
  {
    name: "get_impact_summary",
    description:
      "Get ranked impact analysis across the active window: what changed that actually matters, which direction each change is moving, and severity — ordered by effect on goals, KPIs, and work.",
    inputSchema: {
      type: "object",
      properties: {
        window_hours: { type: "integer", minimum: 1, maximum: 720 },
        limit: { type: "integer", minimum: 1, maximum: 50 },
      },
      additionalProperties: false,
    },
  },
];

export const CANDIDATE_ACIE_RAG_TOOL_DEFINITIONS: Tool[] = [
  {
    name: "rag_ingest_document",
    description:
      "Submit authorized business content for asynchronous ingestion, chunking, and vector indexing into the Spine Knowledge plane. Emits an event-driven receipt; does not block host execution on embedding calculation.",
    inputSchema: {
      type: "object",
      properties: {
        document_title: { type: "string" },
        content_text: { type: "string" },
        source_url: { type: "string" },
        document_type: { type: "string" },
        department_scope: { type: "string" },
      },
      required: ["document_title", "content_text"],
      additionalProperties: false,
    },
  },
  {
    name: "rag_hybrid_search",
    description:
      "Execute hybrid semantic and BM25 search across indexed business context and knowledge. No ingestion prerequisite.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        limit: { type: "integer", minimum: 1, maximum: 50 },
        department_filter: { type: "string" },
        min_similarity: { type: "number", minimum: 0, maximum: 1 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
  {
    name: "rag_get_entity_knowledge_graph",
    description:
      "Retrieve authorized canonical entity relationships and supporting indexed evidence in a graph format.",
    inputSchema: {
      type: "object",
      properties: {
        entity_id: { type: "string" },
        depth: { type: "integer", minimum: 1, maximum: 3 },
      },
      required: ["entity_id"],
      additionalProperties: false,
    },
  },
  {
    name: "rag_synthesize_context",
    description:
      "Compose live, canonical, and retrieved information into a unified, evidence-grounded context envelope.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string" },
        work_item_id: { type: "string" },
        token_budget: { type: "integer", minimum: 500, maximum: 32000 },
      },
      required: ["query"],
      additionalProperties: false,
    },
  },
];

const READ_ONLY_TOOLS = new Set([
  "get_my_continuity",
  "get_active_context",
  "get_my_focus",
  "get_context",
  "get_changes",
  "get_related",
  "get_history",
  "get_commitments",
  "get_decisions",
  "get_permitted_memory",
  "get_relevant_knowledge",
  "get_prepared_work",
  "get_available_actions",
  "get_action_plan",
  "get_goals",
  "get_kpis",
  "get_signals",
  "get_work",
  "get_evidence",
  "get_business_context",
  "get_context_continuity",
  "get_entity_detail",
  "get_change_impact",
  "get_impact_summary",
  "rag_hybrid_search",
  "rag_get_entity_knowledge_graph",
  "rag_synthesize_context",
]);

const DESTRUCTIVE_TOOLS = new Set(["prepare_action", "approve_action", "store_in_spine"]);

export function getSpineMcpTools(enableAcieRagTools = false): Tool[] {
  const definitions = enableAcieRagTools
    ? [...TOOL_DEFINITIONS, ...CANDIDATE_ACIE_RAG_TOOL_DEFINITIONS]
    : TOOL_DEFINITIONS;

  return definitions.map((tool) => ({
    ...tool,
    annotations: {
      title: tool.name
        .split("_")
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
        .join(" "),
      readOnlyHint: READ_ONLY_TOOLS.has(tool.name),
      destructiveHint: DESTRUCTIVE_TOOLS.has(tool.name),
      idempotentHint: READ_ONLY_TOOLS.has(tool.name),
      openWorldHint: false,
    },
  }));
}

const TOOLS: Tool[] = getSpineMcpTools(false);

// ─── Tool Handlers ─────────────────────────────────────────────────────────

async function handleToolCall(
  config: Config,
  name: string,
  args: Record<string, unknown>,
  activeTools: Tool[] = TOOLS
): Promise<{ content: { type: "text"; text: string }[]; isError?: boolean }> {
  try {
    if (!activeTools.some((tool) => tool.name === name)) {
      throw new Error(`Unknown tool: ${name}`);
    }

    const result = await gatewayFetch(
      config,
      `/api/v1/spine-network/tools/${encodeURIComponent(name)}`,
      {
        method: "POST",
        body: JSON.stringify({ arguments: args }),
      }
    );

    return {
      content: [
        {
          type: "text",
          text: JSON.stringify(result, null, 2),
        },
      ],
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `Error: ${message}`,
        },
      ],
    };
  }
}

// ─── Server Factory ────────────────────────────────────────────────────────

export { WebStandardStreamableHTTPServerTransport as SpineStreamableHttpServerTransport };

export function createSpineMcpHttpTransport(options?: {
  sessionIdGenerator?: () => string;
  enableJsonResponse?: boolean;
}): WebStandardStreamableHTTPServerTransport {
  return new WebStandardStreamableHTTPServerTransport(options);
}

// ─── Server Discovery ──────────────────────────────────────────────────────

export interface SpineNetworkServerDiscovery {
  name: string;
  version: string;
  protocolSpecification: ProtocolSpecification;
  supportedTransports: ("stdio" | "streamable-http")[];
  capabilities: {
    toolsCount: number;
    candidateRagToolsCount: number;
    tasksExtension: boolean;
    governedExecution: boolean;
  };
  endpoints: {
    gatewayUrl: string;
    streamableHttpPath: string;
    authUrl: string;
  };
}

export function getSpineNetworkDiscovery(
  config: Partial<Config> = {}
): SpineNetworkServerDiscovery {
  const resolved = ConfigSchema.parse(config);
  return {
    name: resolved.serverName,
    version: "2.0.0",
    protocolSpecification: resolved.protocolSpecification,
    supportedTransports: ["stdio", "streamable-http"],
    capabilities: {
      toolsCount: 29,
      candidateRagToolsCount: CANDIDATE_ACIE_RAG_TOOL_DEFINITIONS.length,
      tasksExtension: true,
      governedExecution: true,
    },
    endpoints: {
      gatewayUrl: resolved.gatewayUrl,
      streamableHttpPath: "/mcp",
      authUrl: "https://auth.spineworkspace.com",
    },
  };
}

// ─── Server Factory ────────────────────────────────────────────────────────

function mapWorkStatusToTaskStatus(
  status: string
): "working" | "input_required" | "completed" | "failed" | "cancelled" {
  switch (status.toLowerCase()) {
    case "completed":
    case "resolved":
    case "done":
      return "completed";
    case "blocked":
    case "waiting_approval":
    case "paused":
      return "input_required";
    case "cancelled":
    case "rejected":
      return "cancelled";
    case "failed":
    case "error":
      return "failed";
    default:
      return "working";
  }
}

export function createSpineMcpServer(config: Partial<Config> = {}): Server {
  const resolvedConfig = ConfigSchema.parse(config);
  const activeTools = getSpineMcpTools(resolvedConfig.enableAcieRagTools);

  const server = new Server(
    {
      name: resolvedConfig.serverName,
      version: "2.0.0",
    },
    {
      capabilities: {
        tools: {
          listChanged: true,
        },
        resources: {
          subscribe: false,
          listChanged: true,
        },
        prompts: {
          listChanged: true,
        },
        tasks: {
          list: {},
          cancel: {},
        },
        logging: {},
      },
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: activeTools,
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: args } = request.params;
    return handleToolCall(resolvedConfig, name, (args as Record<string, unknown>) ?? {}, activeTools);
  });

  server.setRequestHandler(ListTasksRequestSchema, async () => {
    try {
      const result = (await gatewayFetch(
        resolvedConfig,
        "/api/v1/work?status=all&limit=50"
      )) as {
        items?: Array<{
          id?: string;
          work_item_id?: string;
          title?: string;
          status?: string;
          created_at?: string;
          updated_at?: string;
          description?: string;
        }>;
      };
      const items = result.items ?? [];
      const nowIso = new Date().toISOString();
      return {
        tasks: items.map((item) => ({
          taskId: item.id || item.work_item_id || "task-unknown",
          status: mapWorkStatusToTaskStatus(item.status || "active"),
          ttl: null,
          createdAt: item.created_at || nowIso,
          lastUpdatedAt: item.updated_at || nowIso,
          statusMessage: item.title || item.description || "Active work item",
        })),
      };
    } catch {
      return { tasks: [] };
    }
  });

  server.setRequestHandler(GetTaskRequestSchema, async (request) => {
    const { taskId } = request.params;
    try {
      const task = (await gatewayFetch(
        resolvedConfig,
        `/api/v1/work/${encodeURIComponent(taskId)}`
      )) as {
        id?: string;
        work_item_id?: string;
        title?: string;
        status?: string;
        created_at?: string;
        updated_at?: string;
        description?: string;
      };
      const nowIso = new Date().toISOString();
      return {
        taskId: task.id || task.work_item_id || taskId,
        status: mapWorkStatusToTaskStatus(task.status || "active"),
        ttl: null,
        createdAt: task.created_at || nowIso,
        lastUpdatedAt: task.updated_at || nowIso,
        statusMessage: task.title || task.description || "Work item detail",
      };
    } catch (error) {
      throw new Error(
        `Task not found: ${taskId} (${error instanceof Error ? error.message : String(error)})`
      );
    }
  });

  return server;
}

export { TOOLS, TOOL_DEFINITIONS, TOOL_DEFINITIONS as RATIFIED_PUBLIC_TOOLS, ConfigSchema };
export type { Config };
