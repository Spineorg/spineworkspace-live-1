/**
 * OAuth 2.0 Scope Enforcement for MCP tools.
 *
 * Maps MCP tool namespaces to required OAuth scopes.
 * If a token has limited scopes, it cannot invoke tools outside those scopes.
 */

/**
 * Legacy MCP tool → operation scopes. `mcp:tools` / `mcp:resources` are
 * transport scopes granted to every public registrant; they never satisfy an
 * operation permission on their own.
 */
const TOOL_SCOPE_MAP: Record<string, string[]> = {
  "kb.write_session_summary": ["tenant:write", "memory:write"],
  "kb.write_article": ["tenant:write", "memory:write"],
  "kb.get_artifact": ["tenant:read"],
  "kb.list_recent": ["tenant:read"],
  "kb.search": ["tenant:read"],
  "kb.topic_upsert": ["tenant:write"],
  "kb.topic_list": ["tenant:read"],

  "memory.write_conversational": ["memory:write"],
  "memory.read_conversational": ["memory:read"],
  "memory.search_org": ["memory:read"],
  "memory.propose": ["memory:write"],

  "spine.entity.get": ["tenant:read"],
  "spine.entity.list": ["tenant:read"],
  "spine.entity.search": ["tenant:read"],

  "signal.list": ["tenant:read"],
  "proposal.list": ["tenant:read"],
  "proposal.approve": ["tenant:write"],
  "proposal.reject": ["tenant:write"],

  "search.semantic": ["tenant:read", "memory:read"],
};

const LEGACY_READ_SCOPES = new Set(["tenant:read", "memory:read"]);

/** Legacy tools whose every accepted scope is a read scope. */
const LEGACY_READ_TOOLS = new Set(
  Object.entries(TOOL_SCOPE_MAP)
    .filter(([, scopes]) => scopes.every((scope) => LEGACY_READ_SCOPES.has(scope)))
    .map(([name]) => name)
);

/**
 * IW-Spine-Network MCP deliberately does not treat `mcp:tools` as a blanket
 * grant for state promotion, cross-boundary sharing, or approval. Those
 * capabilities must be explicitly consented to and remain subject to runtime
 * authority checks.
 */
const CONTINUITY_BRIDGE_SCOPE_MAP: Record<string, string[]> = {
  get_my_continuity: ["continuity:read", "mcp:resources", "tenant:read"],
  get_active_context: ["continuity:read", "mcp:resources", "tenant:read"],
  get_my_focus: ["continuity:read", "mcp:resources", "tenant:read"],
  get_context: ["continuity:read", "mcp:resources", "tenant:read"],
  get_changes: ["continuity:read", "mcp:resources", "tenant:read"],
  get_related: ["continuity:read", "mcp:resources", "tenant:read"],
  get_history: ["continuity:read", "mcp:resources", "tenant:read"],
  get_commitments: ["continuity:read", "mcp:resources", "tenant:read"],
  get_decisions: ["continuity:read", "mcp:resources", "tenant:read"],
  get_permitted_memory: ["continuity:read", "mcp:resources", "memory:read"],
  get_relevant_knowledge: ["continuity:read", "mcp:resources", "memory:read"],
  ask_twin: ["continuity:think"],
  assign_twin: ["continuity:think", "continuity:write"],
  get_prepared_work: ["continuity:read", "mcp:resources"],
  get_available_actions: ["continuity:read", "mcp:resources"],
  prepare_action: ["continuity:write"],
  get_action_plan: ["continuity:read", "mcp:resources"],
  approve_action: ["continuity:approve"],
  // Observe only admits the host-observation branch; dispatch enforces that boundary.
  store_in_spine: ["continuity:write", "continuity:observe"],
  project_context: ["context:share"],
  relay_state: ["context:share"],
  handoff_agent: ["context:share"],
  delegate_action: ["continuity:write"],
  get_goals: ["continuity:read", "mcp:resources", "tenant:read"],
  get_kpis: ["continuity:read", "mcp:resources", "tenant:read"],
  get_signals: ["continuity:read", "mcp:resources", "tenant:read"],
  get_work: ["continuity:read", "mcp:resources", "tenant:read"],
  get_evidence: ["continuity:read", "mcp:resources", "tenant:read"],
  get_business_context: ["continuity:read", "mcp:resources", "tenant:read"],
  get_context_continuity: ["continuity:read", "mcp:resources", "tenant:read"],
  get_entity_detail: ["continuity:read", "mcp:resources", "tenant:read"],
  get_change_impact: ["continuity:read", "mcp:resources", "tenant:read"],
  get_impact_summary: ["continuity:read", "mcp:resources", "tenant:read"],
  // Internal-only host capability — the "internal" scope is assigned by the
  // Gateway-forwarded trusted channel for host/internal actors, never by a
  // public OAuth grant. The dispatch role gate still runs on top.
  fetch_secret_refs: ["internal"],
};

const ALIAS_TENANT_READ = ["continuity:read", "mcp:resources", "tenant:read"];
const ALIAS_MEMORY_READ = ["continuity:read", "mcp:resources", "memory:read"];
const ALIAS_THINK = ["continuity:think"];
const ALIAS_WRITE = ["continuity:write"];

/**
 * Legacy alias tools forward into canonical Bridge capabilities, so each alias
 * carries the scope of the capability it reaches. Aliases are never a scope
 * bypass. `govern_decide` and `a2a_delegate` are gated in
 * hasContinuityBridgeToolScope with the same rules as approve_action and
 * delegate_action.
 */
const BRIDGE_ALIAS_SCOPE_MAP: Record<string, string[]> = {
  spine_context: ALIAS_TENANT_READ,
  iw_proposal_list: ALIAS_TENANT_READ,
  iw_signal_list: ALIAS_TENANT_READ,
  iw_spine_entity_get: ALIAS_TENANT_READ,
  iw_spine_entity_list: ALIAS_TENANT_READ,
  iw_spine_entity_search: ALIAS_TENANT_READ,
  iw_twin_brief: ALIAS_TENANT_READ,
  govern_list_approvals: ALIAS_TENANT_READ,
  agents_list: ALIAS_TENANT_READ,
  spine_connector_list: ALIAS_TENANT_READ,
  fabric_health: ALIAS_TENANT_READ,
  ai_list_models: ALIAS_TENANT_READ,
  iw_kb_search: ALIAS_MEMORY_READ,
  iw_kb_list_recent: ALIAS_MEMORY_READ,
  iw_kb_get: ALIAS_MEMORY_READ,
  iw_memory_read: ALIAS_MEMORY_READ,
  iw_org_memory_search: ALIAS_MEMORY_READ,
  iw_semantic_search: ALIAS_MEMORY_READ,
  fabric_vector_query: ALIAS_MEMORY_READ,
  iw_twin_chat: ALIAS_THINK,
  ai_chat: ALIAS_THINK,
  fabric_chat: ALIAS_THINK,
  fabric_embed: ALIAS_THINK,
  iw_kb_write: ALIAS_WRITE,
  iw_memory_write: ALIAS_WRITE,
  iw_workflow_trigger: ALIAS_WRITE,
  spine_connector_call: ALIAS_WRITE,
};

const UNSCOPED_BRIDGE_ALIAS_READS = new Set(
  Object.entries(BRIDGE_ALIAS_SCOPE_MAP)
    .filter(([, scopes]) => scopes === ALIAS_TENANT_READ || scopes === ALIAS_MEMORY_READ)
    .map(([name]) => name)
);

function ownScopes(map: Record<string, string[]>, toolName: string): string[] | undefined {
  return Object.prototype.hasOwnProperty.call(map, toolName) ? map[toolName] : undefined;
}

const UNSCOPED_BRIDGE_READ_TOOLS = new Set([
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
]);

export type ContinuityBridgeDistributionProfile = "chatgpt" | "claude" | "gemini" | "perplexity" | "internal";

/**
 * The 29 ratified public semantic Spine tools (ADR-2026-09-27-02).
 * Provider, transport, context-relay, and agent-handoff operations remain internal capabilities.
 */
const RATIFIED_PUBLIC_SEMANTIC_TOOLS: string[] = [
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
  "ask_twin",
  "assign_twin",
  "get_prepared_work",
  "get_available_actions",
  "prepare_action",
  "get_action_plan",
  "approve_action",
  "store_in_spine",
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
];

const BRIDGE_DISTRIBUTION_PROFILES: Record<
  Exclude<ContinuityBridgeDistributionProfile, "internal">,
  { allowed: string[]; publicScopes: string[] }
> = {
  chatgpt: {
    allowed: RATIFIED_PUBLIC_SEMANTIC_TOOLS,
    publicScopes: ["continuity:read", "continuity:observe", "continuity:think", "continuity:write", "continuity:approve"],
  },
  claude: {
    allowed: [
      "get_active_context",
      "get_my_continuity",
      "get_available_actions",
      "ask_twin",
      "assign_twin",
      "get_prepared_work",
      "prepare_action",
      "approve_action",
      "store_in_spine",
    ],
    publicScopes: ["continuity:read", "continuity:observe", "continuity:think", "continuity:write", "continuity:approve"],
  },
  gemini: {
    allowed: [
      "get_active_context",
      "get_my_continuity",
      "get_available_actions",
      "ask_twin",
      "assign_twin",
      "get_prepared_work",
      "prepare_action",
      "approve_action",
      "store_in_spine",
    ],
    publicScopes: ["continuity:read", "continuity:observe", "continuity:think", "continuity:write", "continuity:approve"],
  },
  perplexity: {
    allowed: [
      "get_active_context",
      "get_my_continuity",
      "get_available_actions",
      "ask_twin",
      "assign_twin",
      "get_prepared_work",
      "prepare_action",
      "approve_action",
      "store_in_spine",
    ],
    publicScopes: ["continuity:read", "continuity:observe", "continuity:think", "continuity:write", "continuity:approve"],
  },
};

export { BRIDGE_DISTRIBUTION_PROFILES };

/** Get the public tool subset for a marketplace distribution profile. */
export function toolsForDistributionProfile(
  profile: ContinuityBridgeDistributionProfile,
  tools: Array<{ name: string }>
): Array<{ name: string }> {
  if (profile === "internal") {
    return tools;
  }

  const allowed = new Set(BRIDGE_DISTRIBUTION_PROFILES[profile].allowed);
  return tools.filter((tool) => allowed.has(tool.name));
}

/** Get the public OAuth scope set required by a marketplace distribution profile. */
export function scopesForDistributionProfile(
  profile: ContinuityBridgeDistributionProfile
): string[] {
  if (profile === "internal") {
    return Array.from(
      new Set(Object.values(CONTINUITY_BRIDGE_SCOPE_MAP).flatMap((scopes) => scopes))
    );
  }

  return BRIDGE_DISTRIBUTION_PROFILES[profile].publicScopes;
}

/**
 * Check if the given token scopes allow access to a legacy MCP tool.
 *
 * Rules (fail closed):
 * - Unknown or inherited tool names are denied.
 * - Empty scopes reach this check only from secret-authenticated principals
 *   (verifyAuth rejects scope-less OAuth), and grant read tools only.
 * - The server-assigned `internal` scope (trusted Gateway host/internal
 *   actors) satisfies any mapped legacy tool.
 * - Otherwise the token must hold one of the tool's operation scopes;
 *   `mcp:tools` is not a superscope.
 */
export function hasToolScope(toolName: string, tokenScopes: string | undefined): boolean {
  const requiredScopes = ownScopes(TOOL_SCOPE_MAP, toolName);
  if (!requiredScopes) return false;

  if (!tokenScopes || tokenScopes.trim() === "") return LEGACY_READ_TOOLS.has(toolName);

  const scopes = new Set(tokenScopes.split(/\s+/).filter(Boolean));
  if (scopes.has("internal")) return true;

  return requiredScopes.some((s) => scopes.has(s));
}

/** Filter legacy tool definitions to those accessible with the given scopes. */
export function filterToolsByScope<T extends { name: string }>(
  tools: T[],
  tokenScopes: string | undefined
): T[] {
  return tools.filter((t) => hasToolScope(t.name, tokenScopes));
}

/** Scope check for the semantic IW-Spine-Network facade. */
export function hasContinuityBridgeToolScope(
  toolName: string,
  tokenScopes: string | undefined
): boolean {
  if (!tokenScopes || tokenScopes.trim() === "") {
    return UNSCOPED_BRIDGE_READ_TOOLS.has(toolName) || UNSCOPED_BRIDGE_ALIAS_READS.has(toolName);
  }

  const scopes = new Set(tokenScopes.split(" ").filter(Boolean));
  if (toolName === "approve_action" || toolName === "govern_decide") {
    return scopes.has("continuity:approve");
  }
  if (toolName === "delegate_action" || toolName === "a2a_delegate") {
    return scopes.has("continuity:write") && scopes.has("context:share");
  }
  const requiredScopes =
    ownScopes(CONTINUITY_BRIDGE_SCOPE_MAP, toolName) ?? ownScopes(BRIDGE_ALIAS_SCOPE_MAP, toolName);
  if (!requiredScopes) return false;

  return requiredScopes.some((scope) => scopes.has(scope));
}

/** Filter the Bridge catalog by distribution profile without accidentally granting privileged tools. */
export function filterContinuityBridgeToolsByProfile<T extends { name: string }>(
  tools: T[],
  profile: ContinuityBridgeDistributionProfile
): T[] {
  if (profile === "internal") {
    return tools;
  }

  const allowed = new Set(BRIDGE_DISTRIBUTION_PROFILES[profile].allowed);
  return tools.filter((tool) => allowed.has(tool.name));
}

/** Filter the Bridge catalog by OAuth token scopes. */
export function filterContinuityBridgeToolsByScope<T extends { name: string }>(
  tools: T[],
  tokenScopes: string | undefined
): T[] {
  return tools.filter((tool) => hasContinuityBridgeToolScope(tool.name, tokenScopes));
}

/** Filter the Bridge catalog without accidentally granting privileged tools. */
export function filterIwSpineNetworkToolsByScope<T extends { name: string }>(
  tools: T[],
  tokenScopes: string | undefined
): T[] {
  return tools.filter((tool) => hasContinuityBridgeToolScope(tool.name, tokenScopes));
}
