/**
 * @spineworkspace/service-capability
 *
 * Read-only view over the canonical Capability Fabric registry.
 *
 * Resolution that binds an intent to a tenant connection, and every decision
 * about whether it may run, belongs to Governance — this service never issues
 * an execution plan, a decision or an approval, so it cannot become a second
 * authority path.
 */

import {
  createCanonicalRegistry,
  type JSONSchema,
  type SemanticCapability,
  type ToolCapability,
} from "@spineworkspace/capability";
import capabilityRegistryConfig from "../../../config/capabilities/capability-registry.json";

type EffectClass = "read" | "write";
type RouteKind = "connector" | "mcp_pool";

interface ConfiguredCandidateRoute {
  readonly route_kind: RouteKind;
  readonly integration_id?: string;
  readonly provider?: string;
  readonly activation: "instant_when_eligible";
  readonly [key: string]: unknown;
}

interface ConfiguredSemanticCapability {
  readonly id: string;
  readonly domain: string;
  readonly name: string;
  readonly description: string;
  readonly semantic_intent: string;
  readonly input_schema: JSONSchema;
  readonly output_schema?: JSONSchema;
  readonly schema_source: string;
  readonly default_policy: {
    readonly effect_class: EffectClass;
    readonly risk_class: string;
    readonly reversibility: string;
    readonly requires_approval: boolean;
  };
  readonly evidence_requirements: readonly string[];
  readonly policy_refs: readonly string[];
  readonly activation_policy: "instant_when_eligible";
  readonly candidate_routes: readonly ConfiguredCandidateRoute[];
  readonly discovery_keywords?: readonly string[];
}

interface CapabilityAuthorityConfig {
  readonly version: string;
  readonly status: string;
  readonly description: string;
  readonly activation_contract: {
    readonly mode: "instant_when_eligible";
    readonly [key: string]: unknown;
  };
  readonly coverage: {
    readonly persisted_integrations: number;
    readonly semantic_capabilities: number;
    readonly [key: string]: unknown;
  };
  readonly semantic_capabilities: readonly ConfiguredSemanticCapability[];
}

const authority = capabilityRegistryConfig as unknown as CapabilityAuthorityConfig;
const registry = createCanonicalRegistry();

function toSemanticCapability(
  configured: ConfiguredSemanticCapability,
): SemanticCapability {
  return {
    id: configured.id,
    domain: configured.domain,
    name: configured.name,
    description: configured.description,
    inputSchema: configured.input_schema,
    outputSchema: configured.output_schema,
    semanticIntent: configured.semantic_intent,
    evidenceRequirements: configured.evidence_requirements,
    policyRefs: configured.policy_refs,
  };
}

/**
 * The complete descriptive semantic catalogue comes from the governing config.
 * Provider resolution still occurs exclusively in Governance/resolveCapability().
 */
export function listSemanticCapabilities(): readonly SemanticCapability[] {
  return authority.semantic_capabilities.map(toSemanticCapability);
}

export function listToolCapabilities(capabilityId?: string): readonly ToolCapability[] {
  return registry.listTools(capabilityId);
}

export function describeCapability(capabilityId: string): {
  semantic: SemanticCapability;
  tools: readonly ToolCapability[];
  candidateRoutes: readonly ConfiguredCandidateRoute[];
  activationPolicy: "instant_when_eligible";
  defaultPolicy: ConfiguredSemanticCapability["default_policy"];
  schemaSource: string;
} | null {
  const configured = authority.semantic_capabilities.find(
    (capability) => capability.id === capabilityId,
  );
  if (!configured) return null;

  return {
    semantic: toSemanticCapability(configured),
    tools: registry.listTools(capabilityId),
    candidateRoutes: configured.candidate_routes,
    activationPolicy: configured.activation_policy,
    defaultPolicy: configured.default_policy,
    schemaSource: configured.schema_source,
  };
}

export function discoverCapabilities(options: {
  query?: string;
  domain?: string;
  effectClass?: EffectClass;
} = {}): readonly ConfiguredSemanticCapability[] {
  const query = options.query?.trim().toLowerCase();
  const domain = options.domain?.trim().toLowerCase();

  return authority.semantic_capabilities
    .filter((capability) => {
      if (domain && capability.domain.toLowerCase() !== domain) return false;
      if (
        options.effectClass &&
        capability.default_policy.effect_class !== options.effectClass
      ) {
        return false;
      }
      if (!query) return true;

      const searchable = [
        capability.id,
        capability.name,
        capability.description,
        capability.semantic_intent,
        ...(capability.discovery_keywords ?? []),
      ]
        .join(" ")
        .toLowerCase();

      // Multi-word intents (e.g. "customer renewal") match when ANY token hits;
      // exact phrase hits rank higher via the scoring sort below.
      const tokens = query.split(/\s+/).filter((t) => t.length > 1);
      return searchable.includes(query) || tokens.some((t) => searchable.includes(t));
    })
    .sort((a, b) => {
      const score = (c: ConfiguredSemanticCapability) => {
        const s = [
          c.id,
          c.name,
          c.description,
          c.semantic_intent,
          ...(c.discovery_keywords ?? []),
        ]
          .join(" ")
          .toLowerCase();
        const tokens = query!.split(/\s+/).filter((t) => t.length > 1);
        return (
          (s.includes(query!) ? 10 : 0) +
          tokens.filter((t) => s.includes(t)).length
        );
      };
      return score(b) - score(a) || a.id.localeCompare(b.id);
    });
}

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/health") {
      return json({
        service: "capability",
        status: "healthy",
        registry: "capability-fabric/1",
        authority_version: authority.version,
        activation_mode: authority.activation_contract.mode,
      });
    }

    if (url.pathname === "/v1/capabilities" && request.method === "GET") {
      // The catalogue is descriptive only. It carries no tenant connection and
      // no policy state, so it can never be mistaken for permission to act.
      return json({
        registry_version: authority.version,
        activation_mode: authority.activation_contract.mode,
        capabilities: listSemanticCapabilities(),
        message:
          "Descriptive catalogue only. Resolution, governance and approval happen in the Governance service.",
      });
    }

    if (url.pathname === "/v1/capabilities/discover" && request.method === "GET") {
      const effectClassParam = url.searchParams.get("effect_class");
      const effectClass: EffectClass | undefined =
        effectClassParam === "read" || effectClassParam === "write"
          ? effectClassParam
          : undefined;
      const capabilities = discoverCapabilities({
        query: url.searchParams.get("q") || undefined,
        domain: url.searchParams.get("domain") || undefined,
        effectClass,
      });

      return json({
        registry_version: authority.version,
        activation_mode: authority.activation_contract.mode,
        count: capabilities.length,
        capabilities: capabilities.map((capability) => ({
          semantic: toSemanticCapability(capability),
          default_policy: capability.default_policy,
          activation_policy: capability.activation_policy,
          candidate_routes: capability.candidate_routes,
          schema_source: capability.schema_source,
        })),
        message:
          "Discovery returns candidate capability metadata only. Tenant binding, credentials, scopes, health, authorization and governance are resolved at execution time.",
      });
    }

    const detail = url.pathname.match(/^\/v1\/capabilities\/(.+)$/);
    if (detail && request.method === "GET") {
      const described = describeCapability(decodeURIComponent(detail[1]));
      return described ? json(described) : json({ error: "unknown_capability" }, 404);
    }

    return json({ error: "not_found" }, 404);
  },
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}
