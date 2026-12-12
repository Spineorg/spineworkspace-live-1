/** L1 declarations constrain L2 metadata. They never attest a live connection. */
import capabilityDocument from "../../../config/capabilities/capability-registry.json";
import integrationDocument from "../../../config/capabilities/mcp-global.json";
import {
  TOOL_CAPABILITIES,
  canonicalize,
  isWriteCapableTool,
  isRegistrySemantic,
  type SemanticCapability,
  type ToolCapability,
} from "@spineworkspace/capability";
import type { CapabilityToolRegistration } from "./capability-registry-store";

type Candidate = {
  route_kind: string;
  source_kind?: string;
  source_kinds?: string[];
  integration_id?: string;
  provider?: string;
  connection_type?: string;
  operation?: string;
  enabled?: boolean;
};
type Declaration = {
  id: string;
  domain: string;
  name: string;
  description: string;
  input_schema: unknown;
  output_schema?: unknown;
  semantic_intent?: string;
  evidence_requirements?: string[];
  policy_refs?: string[];
  default_policy: {
    effect_class: string;
    risk_class: string;
    reversibility: string;
    requires_approval: boolean;
  };
  candidate_routes: Candidate[];
};
const declarations: readonly Declaration[] = capabilityDocument.semantic_capabilities;
const byId = new Map(declarations.map((row) => [row.id, row]));
const integrations = new Map(integrationDocument.servers.map((row) => [row.id, row]));
const risk = ["read", "low", "medium", "high", "critical"];
const reversibility = ["reversible", "compensatable", "irreversible"];
export class RegistryAuthorityError extends Error {
  constructor(
    readonly code: string,
    readonly status = 409
  ) {
    super(code);
  }
}
export function canonicalSemantic(id: string): SemanticCapability | undefined {
  const row = byId.get(id);
  if (!row) return undefined;
  const semantic = {
    id: row.id,
    domain: row.domain,
    name: row.name,
    description: row.description,
    inputSchema: row.input_schema,
    outputSchema: row.output_schema,
    semanticIntent: row.semantic_intent,
    evidenceRequirements: row.evidence_requirements ?? [],
    policyRefs: row.policy_refs ?? [],
  };
  if (!isRegistrySemantic(semantic))
    throw new RegistryAuthorityError("canonical_declaration_invalid", 503);
  return semantic;
}
export function requireCanonicalSemantic(input: SemanticCapability): SemanticCapability {
  const canonical = canonicalSemantic(input.id);
  if (!canonical) throw new RegistryAuthorityError("semantic_not_declared");
  // Metadata callers cannot replace schemas/policy by reusing an existing id.
  if (
    canonicalize(input.inputSchema) !== canonicalize(canonical.inputSchema) ||
    canonicalize(input.outputSchema ?? null) !== canonicalize(canonical.outputSchema ?? null) ||
    input.domain !== canonical.domain
  )
    throw new RegistryAuthorityError("semantic_contract_drift");
  return canonical;
}
export type ToolAdmission = { tool: ToolCapability; reason: string | null };
export function admitCanonicalTool(
  tool: ToolCapability,
  registration: CapabilityToolRegistration
): ToolAdmission {
  const declaration = byId.get(tool.capabilityId);
  if (!declaration)
    return {
      tool: { ...tool, enabled: false },
      reason: "semantic_not_declared",
    };
  if (!tool.sourceKind || tool.sourceKind !== registration.sourceKind)
    throw new RegistryAuthorityError("tool_source_mismatch");
  if (
    !["canonical_seed", "discovered", "manual"].includes(registration.registrationOrigin) ||
    !["pending", "approved", "rejected"].includes(registration.reviewStatus)
  )
    throw new RegistryAuthorityError("invalid_registration");
  const candidate = declaration.candidate_routes.find((route) => {
    if (!(route.source_kinds ?? [route.source_kind]).includes(tool.sourceKind)) return false;
    if (route.route_kind === "mcp_pool")
      return tool.route === "mcp_pool" && route.integration_id === tool.provider;
    return (
      route.provider === tool.provider &&
      route.connection_type === tool.connectionType &&
      route.operation === tool.operation &&
      (route.route_kind === "connector" ? tool.route === "connector" : tool.route === "spine_plane")
    );
  });
  let reason: string | null = candidate ? null : "route_not_declared";
  if (candidate?.enabled === false) reason = "route_disabled";
  if (candidate?.integration_id) {
    const integration = integrations.get(candidate.integration_id);
    if (!integration) reason = "integration_not_declared";
    else if (integration.state === "revoked")
      throw new RegistryAuthorityError("registry_authorization_revoked", 403);
    else if (["disabled", "deprecated", "unreachable"].includes(integration.state))
      reason = `integration_${integration.state}`;
  }
  if (
    risk.indexOf(tool.riskClass) < risk.indexOf(declaration.default_policy.risk_class) ||
    reversibility.indexOf(tool.reversibility) <
      reversibility.indexOf(declaration.default_policy.reversibility)
  )
    reason = "tool_policy_weakened";
  if (declaration.default_policy.effect_class === "read" && isWriteCapableTool(tool))
    reason = "effect_contract_mismatch";
  const mutating = isWriteCapableTool(tool) || tool.riskClass !== "read";
  // An inventory caller cannot self-approve a dynamic write. Only exact reviewed
  // source definitions may be bootstrapped; Console snapshot reviews grant nothing.
  if (
    mutating &&
    (registration.registrationOrigin === "discovered" || registration.reviewStatus !== "approved")
  )
    reason = "write_policy_review_required";
  if (
    (mutating && registration.registrationOrigin !== "discovered") ||
    candidate?.route_kind !== "mcp_pool"
  ) {
    const seed = TOOL_CAPABILITIES.find((row) => row.id === tool.id);
    const contract = (value: ToolCapability) => ({
      ...value,
      enabled: undefined,
      sourceKind: undefined,
      transport: undefined,
      route: value.route ?? "connector",
    });
    if (!seed || canonicalize(contract(seed)) !== canonicalize(contract(tool)))
      reason = "write_definition_not_reviewed";
  }
  if (registration.reviewStatus === "rejected") reason = "tool_review_rejected";
  return {
    tool: { ...tool, enabled: tool.enabled && reason === null },
    reason,
  };
}
export async function registryDeclarationEvidence() {
  const bytes = new TextEncoder().encode(
    canonicalize({
      capabilities: capabilityDocument,
      integrations: integrationDocument,
    })
  );
  const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
  return {
    owner: "integration-management",
    version: "registry-authority.v1",
    declarationHash: hash,
    capabilityVersion: capabilityDocument.version,
    integrationVersion: integrationDocument.version,
    semanticCount: declarations.length,
    integrationCount: integrations.size,
    sources: [
      "config/capabilities/capability-registry.json",
      "config/capabilities/mcp-global.json",
    ],
    runtimeAuthorization: "tenant_binding_and_governance",
    snapshotReviewsAuthorizeExecution: false,
  };
}
