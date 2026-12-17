export interface CapabilityContract {
  schema_version: string;
  agent_id: string;
  tenant_id: string;
  name: string;
  description: string;
  runtime: Record<string, string>;
  inference: Record<string, unknown>;
  retrieval: Record<string, unknown>;
  memory: Record<string, unknown>;
  spine: Record<string, unknown>;
  tools: {
    protocol: string;
    server: string;
    read_tools: string[];
    propose_tools: string[];
    blocked_tools: string[];
  };
  governance: Record<string, unknown>;
}

export const CAPABILITY_CONTRACT: CapabilityContract = {
  schema_version: "2.0",
  agent_id: "iw-twin-agent",
  tenant_id: "dynamic",
  name: "SpineWorkspace Twin Agent",
  description:
    "Cloudflare-native user-facing stateful Twin Agent runtime. Powered by Durable Objects, Workers AI, and JWT-secured isolated tenant spaces.",
  runtime: {
    platform: "cloudflare-agents-sdk",
    worker: "iw-agent-runtime",
    durable_objects:
      "TwinAgent (TWIN_AGENT) + TenantBrainDO (TENANT_BRAIN) — 100% Cloudflare-native stateful DOs",
    url: "https://agent-runtime.spineworkspace.com",
  },
  inference: {
    provider: "intelligence-worker-bindings",
    // Twin voice = Grok (xAI) per founder decision. Model-agnostic underneath:
    // capability-contract → ai-gateway → INTELLIGENCE /v1/chat/completions → AI Gateway → OpenRouter.
    // Workers AI (@cf/meta/llama-3.1-8b-instruct) remains the edge fallback.
    default_model: "openrouter/x-ai/grok-4.1-fast",
    voice: "grok",
  },
  retrieval: {
    transport: "binding_first",
    knowledge: { binding: "KNOWLEDGE", service: "spineworkspace-knowledge" },
    conversational_cache: { binding: "CACHE", shared_kv: "16c5d1dcbfc2460882d8b8f72ee8abc9" },
    mcp: { binding: "CONNECTOR", service: "spineworkspace-connector" },
  },
  memory: {
    write_rule: "continuity_pipeline_writes",
    writer: "continuity",
    forbidden: ["direct_supabase_write"],
  },
  spine: {
    read_only: true,
  },
  tools: {
    protocol: "mcp",
    server: "spineworkspace-connector",
    read_tools: [
      "kb.search",
      "memory.search_org",
      "book.get_episodes",
      "book.get_episode",
      "book.search_by_entity",
      "spine.entity.get",
      "spine.entity.list",
      "spine.engineering",
      "signal.list",
      "proposal.list",
    ],
    propose_tools: ["book.create_episode", "book.add_primitive"],
    blocked_tools: ["memory.promote_without_approval"],
  },
  governance: {
    human_approval: "L2_promotion_queue",
    decision_ttl_days: 30,
    spine_wins_on_conflict: true,
  },
};

export function listAllowedTools(): string[] {
  return [...CAPABILITY_CONTRACT.tools.read_tools, ...CAPABILITY_CONTRACT.tools.propose_tools];
}

export function isToolAllowed(name: string): boolean {
  if (CAPABILITY_CONTRACT.tools.blocked_tools.includes(name)) return false;
  return listAllowedTools().includes(name);
}
