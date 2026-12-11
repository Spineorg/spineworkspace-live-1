/**
 * Discovery tools — the L3 session-projection surface over the canonical
 * capability registry.
 *
 *   discover_capabilities({intent})  → semantic capabilities matching intent,
 *                                       with lifecycle-eligible candidates
 *   discover_connectors({state?})    → persisted integrations + lifecycle
 *                                       state (+ tenant overlay from D1)
 *
 * The registries are bundled at build time from
 * config/capabilities/*.json — the single source of truth enforced by
 * scripts/validate/validate-capability-registry.mjs. Providers are NEVER the
 * semantic contract: callers get capability ids and lifecycle states,
 * not provider topology.
 */
import { z } from "zod";
import capabilityRegistry from "../../../../config/capabilities/capability-registry.json";
import mcpGlobal from "../../../../config/capabilities/mcp-global.json";
import type { Bindings } from "./tools";
import type { Log } from "./tools";

// ── Registry types (structural, matches the JSON contracts) ──────────────────

interface Candidate {
  kind: "mcp_pool" | "connector" | "host" | "iw_native";
  integration?: string;
  provider?: string;
  priority: number;
  note?: string;
}

interface Capability {
  id: string;
  domain: string;
  name: string;
  description: string;
  semantic_intent: string;
  access: "read" | "write";
  risk_class: string;
  reversibility: string;
  approval_required: boolean;
  required_scopes: string[];
  lifecycle_eligible?: string[];
  evidence_expectations?: string[];
  policy_refs?: string[];
  keywords: string[];
  candidates: Candidate[];
}

interface McpServerEntry {
  id: string;
  type: string;
  transport: string;
  state: string;
  activation: string;
  exposed_globally: boolean;
  discoverable: boolean;
  owner_plane: string;
  state_reason?: string;
  capabilities?: string[];
  notes?: string;
}

// ── Semantic-registry adapter ────────────────────────────────────────────────
// capability-registry.json now stores `semantic_capabilities` (semantic_intent,
// default_policy, candidate_routes). Adapt entries into the consumed shape.

interface SemanticRoute {
  route_kind?: string;
  source_kind?: string;
  integration_id?: string;
  provider?: string;
  tool_binding?: string;
  activation?: string;
}

interface SemanticCapability {
  id: string;
  domain: string;
  name?: string;
  description?: string;
  semantic_intent?: string;
  discovery_keywords?: string[];
  default_policy?: {
    effect_class?: string;
    risk_class?: string;
    reversibility?: string;
    requires_approval?: boolean;
  };
  evidence_requirements?: string[];
  policy_refs?: string[];
  candidate_routes?: SemanticRoute[];
}

function toCapability(c: SemanticCapability): Capability {
  return {
    id: c.id,
    domain: c.domain,
    name: c.name ?? c.id,
    description: c.description ?? "",
    semantic_intent: c.semantic_intent ?? "",
    access: c.default_policy?.effect_class === "read" ? "read" : "write",
    risk_class: c.default_policy?.risk_class ?? "unknown",
    reversibility: c.default_policy?.reversibility ?? "unknown",
    approval_required: c.default_policy?.requires_approval ?? false,
    required_scopes: [],
    evidence_expectations: c.evidence_requirements,
    policy_refs: c.policy_refs,
    keywords:
      c.discovery_keywords && c.discovery_keywords.length > 0
        ? c.discovery_keywords
        : [
            ...c.id.split("."),
            ...(c.name ?? "").split(/[·\s]+/),
          ]
            .map((w) => w.trim().toLowerCase())
            .filter((w) => w.length > 2),
    candidates: (c.candidate_routes ?? []).map((r, i) => ({
      kind:
        r.route_kind === "mcp_pool"
          ? "mcp_pool"
          : r.route_kind === "connector"
            ? "connector"
            : "iw_native",
      integration: r.integration_id,
      provider: r.provider ?? r.source_kind,
      priority: i + 1,
    })),
  };
}

const CAPABILITIES = (capabilityRegistry.semantic_capabilities as unknown as SemanticCapability[]).map(
  toCapability
);
/** Server lifecycle states that count as eligible for instant activation. */
const DEFAULTS = { lifecycle_eligible: ["available"] };
const INTEGRATIONS = new Map(
  (mcpGlobal.servers as unknown as McpServerEntry[]).map((s) => [s.id, s])
);

// ── discover_capabilities ────────────────────────────────────────────────────

export const DiscoverCapabilitiesSchema = z.object({
  intent: z.string().min(1),
  domain: z.string().optional(),
  include_unavailable: z.boolean().default(false),
  limit: z.number().int().min(1).max(25).default(10),
});

interface ScoredCapability {
  capability: Capability;
  score: number;
  matched_keywords: string[];
}

function scoreCapability(cap: Capability, query: string): ScoredCapability | null {
  const matched: string[] = [];
  let score = 0;
  for (const kw of cap.keywords ?? []) {
    const needle = kw.toLowerCase();
    if (query.includes(needle)) {
      matched.push(kw);
      score += needle.includes(" ") ? 3 : 1; // multi-word matches weigh more
    }
  }
  if (matched.length === 0) return null;
  if (query.includes(cap.domain.toLowerCase())) score += 1;
  if (query.includes(cap.id.toLowerCase())) score += 5;
  return { capability: cap, score, matched_keywords: matched };
}

export async function discoverCapabilities(
  input: z.infer<typeof DiscoverCapabilitiesSchema>,
  _env: Bindings,
  _log: Log
): Promise<unknown> {
  const query = input.intent.toLowerCase();

  const scored = CAPABILITIES.filter((c) => !input.domain || c.domain === input.domain)
    .map((c) => scoreCapability(c, query))
    .filter((s): s is ScoredCapability => s !== null)
    .sort((a, b) => b.score - a.score)
    .slice(0, input.limit);

  const eligibleStates = new Set(DEFAULTS.lifecycle_eligible);
  const results = scored.map(({ capability, score, matched_keywords }) => {
    const candidates = (capability.candidates ?? []).map((cand) => {
      if (cand.kind === "mcp_pool") {
        const srv = INTEGRATIONS.get(cand.integration ?? "");
        const state = srv?.state ?? "unregistered";
        const eligible =
          srv !== undefined &&
          (eligibleStates.has(state) || (state === "degraded" && capability.access === "read"));
        return {
          kind: cand.kind,
          integration: cand.integration,
          priority: cand.priority,
          lifecycle_state: state,
          eligible,
        };
      }
      // connector / host / iw_native — resolver decides at binding time;
      // when the provider names a configured server, surface its real state
      const providerServer = INTEGRATIONS.get(cand.integration ?? cand.provider ?? "");
      if (providerServer) {
        const state = providerServer.state ?? "unregistered";
        return {
          kind: cand.kind,
          provider: cand.provider,
          integration: cand.integration ?? cand.provider,
          priority: cand.priority,
          lifecycle_state: state,
          eligible:
            eligibleStates.has(state) ||
            (state === "degraded" && capability.access === "read"),
        };
      }
      return {
        kind: cand.kind,
        provider: cand.provider,
        priority: cand.priority,
        lifecycle_state: "resolver_dependent",
        eligible: true,
      };
    });
    return {
      id: capability.id,
      domain: capability.domain,
      name: capability.name,
      description: capability.description,
      access: capability.access,
      risk_class: capability.risk_class,
      approval_required: capability.approval_required,
      required_scopes: capability.required_scopes,
      matched_keywords,
      score,
      candidates: input.include_unavailable
        ? candidates
        : candidates.filter((c: { eligible: boolean }) => c.eligible),
    };
  });

  return {
    intent: input.intent,
    discovered: results.length,
    capabilities: results,
    note: "Discovery only — no execution. Resolution applies tenant binding, scopes, health, and policy at prepare_action time.",
  };
}

// ── discover_connectors ──────────────────────────────────────────────────────

export const DiscoverConnectorsSchema = z.object({
  tenant_id: z.string().min(1),
  state: z.string().optional(),
  owner_plane: z.string().optional(),
  include_deprecated: z.boolean().default(false),
  limit: z.number().int().min(1).max(200).default(100),
});

interface TenantConnectionRow {
  provider?: string;
  connection_id?: string;
  status?: string;
  [k: string]: unknown;
}

export async function discoverConnectors(
  input: z.infer<typeof DiscoverConnectorsSchema>,
  env: Bindings,
  log: Log
): Promise<unknown> {
  // Tenant overlay — best-effort; a missing table degrades to registry-only.
  const tenantState = new Map<string, TenantConnectionRow>();
  if (env.DB) {
    try {
      const rows = await env.DB.prepare(
        `SELECT provider, nango_connection_id AS connection_id, status
         FROM tenant_integrations WHERE tenant_id = ?`
      )
        .bind(input.tenant_id)
        .all<TenantConnectionRow>();
      for (const r of rows.results ?? []) {
        if (r.provider) tenantState.set(r.provider, r);
      }
    } catch (err) {
      log?.warn?.("discover_connectors: tenant overlay unavailable", { err: String(err) });
    }
    try {
      const rows = await env.DB.prepare(
        `SELECT provider, connection_id, status
         FROM tenant_connections WHERE tenant_id = ?`
      )
        .bind(input.tenant_id)
        .all<TenantConnectionRow>();
      for (const r of rows.results ?? []) {
        if (r.provider && !tenantState.has(r.provider)) tenantState.set(r.provider, r);
      }
    } catch {
      // table may not exist in this environment — registry-only is fine
    }
  }

  const entries = (mcpGlobal.servers as unknown as McpServerEntry[])
    .filter((s) => s.discoverable || input.include_deprecated)
    .filter((s) => input.include_deprecated || s.state !== "deprecated")
    .filter((s) => !input.state || s.state === input.state)
    .filter((s) => !input.owner_plane || s.owner_plane === input.owner_plane)
    .slice(0, input.limit)
    .map((s) => {
      const tenant = tenantState.get(s.id);
      return {
        id: s.id,
        transport: s.transport,
        owner_plane: s.owner_plane,
        lifecycle_state: s.state,
        activation: s.activation,
        state_reason: s.state_reason,
        exposed_globally: s.exposed_globally,
        capabilities: s.capabilities ?? [],
        tenant_connection: tenant
          ? { connection_id: tenant.connection_id, status: tenant.status }
          : null,
      };
    });

  const byState: Record<string, number> = {};
  for (const e of entries) byState[e.lifecycle_state] = (byState[e.lifecycle_state] ?? 0) + 1;

  return {
    tenant_id: input.tenant_id,
    persisted: entries.length,
    by_state: byState,
    connectors: entries,
    note: "Persisted ≠ loaded. Activation happens per-work via the capability resolver — discovery shows lifecycle, not authorization.",
  };
}
