export interface ChatParams {
  message: string;
  session_id?: string;
  agent_id?: string;
  use_knowledge?: boolean;
  entity_id?: string;
  accountId?: string;
  account_id?: string;
  entity?: { id?: string; name?: string; type?: string };
  history?: Array<{ role: string; content: string }>;
}

export interface ExecutionPackage {
  id: string;
  version: string;
  source: string;
  tenantId: string;
  createdAt: string;
  status: string;
  title?: string;
  workflows: string[];
  tools: string[];
  executionInstructions: string;
  relatedProposalIds: string[];
  contextSummary: string;
  note: string;
  lineage: {
    proposedBy: string;
    approved: boolean;
    exportedAt: string;
  };
}

export interface TwinState {
  tenant_id: string;
  user_id: string;
  session_id?: string;
  last_brief?: string;
  last_reasoning?: string;
  active_proposals: Array<{
    id: string;
    title: string;
    summary: string;
    confidence: number;
    status: "proposed" | "in_review" | "approved" | "rejected" | "executed";
    created_at: string;
  }>;
  handoffs?: ExecutionPackage[];
  last_message?: string;
  last_reply?: string;
  context_hits: number;
  updated_at: string;

  learned_profile?: {
    recent_lessons: string[];
    focus_priorities: string[];
    communication_style: string;
    success_patterns: string[];
    risk_tolerance_signals: string[];
    last_daily_reflection: string;
    profile_version: number;
  };

  outcome_history?: Array<{
    proposal_id?: string;
    outcome: "success" | "partial" | "failure" | "blocked";
    notes?: string;
    user_reaction?: string;
    at: string;
  }>;
  reflection_history?: Array<{
    at: string;
    lessons_count: number;
    synthesis?: string;
    profile_version: number;
  }>;
  last_reflection_at?: string;
}

export interface Env {
  // Durable Object namespaces
  TWIN_AGENT: DurableObjectNamespace;
  CONFIGURATION_AGENT?: DurableObjectNamespace;
  TENANT_BRAIN: DurableObjectNamespace;

  // Databases & storage
  D1: D1Database;
  CACHE: KVNamespace;
  AI: any; // Cloudflare Workers AI

  // Live Service bindings for the legacy Cloudflare Twin fallback and
  // supporting control-plane services. The canonical Twin runtime is Hermes
  // Agent (ADR-2026-09-19-01); no model/provider is user-facing.
  INTELLIGENCE: Fetcher;
  PIPELINE: Fetcher;
  CONTINUITY: Fetcher;
  CONNECTOR: Fetcher;
  KNOWLEDGE: Fetcher;

  // Variables
  ENVIRONMENT: string;
  LOG_LEVEL: string;
  DEFAULT_CHAT_MODEL: string;
  /** Host-connected model keys (ChatGPT, Grok, Google, Anthropic, OpenRouter) */
  OPENAI_API_KEY?: string;
  XAI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  OPENROUTER_API_KEY?: string;

  // Optional JWT Secret for validating inbound tenant connections
  JWT_SECRET?: string;
  /** Private Gateway service assertion; never a public browser token. */
  GATEWAY_CONNECTOR_AUTH_SECRET?: string;

  /** Optional Supermemory historical recall (C13 — non-authoritative episodic plane). Set via wrangler secret / .dev.vars — never a plain var. */
  SUPERMEMORY_API_KEY?: string;
  SUPERMEMORY_CONTAINER_TAG?: string;
}

export interface SessionLogParams {
  session_id: string;
  agent_id: string;
  content: string;
  kind?:
    | "ai_chat"
    | "twin_session"
    | "twin_reflection"
    | "twin_learning"
    | "worker_handoff"
    | "ingest"
    | "manual";
}

export interface EcosystemCallParams {
  tenant_id?: string;
  target:
    | "intelligence"
    | "ai-gateway"
    | "continuity"
    | "memory-pipeline"
    | "mcp"
    | "connector"
    | "spine"
    | "pipeline"
    | "ai-search";
  action?: string;
  params?: Record<string, unknown>;
}
