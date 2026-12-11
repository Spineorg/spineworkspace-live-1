/**
 * G-05 Spine Agent contract.
 *
 * A Spine Agent is assignable only while this contract is present, belongs to
 * the requesting tenant, and is lifecycle-active. Disabling or retiring the
 * agent keeps the identity and blocks new assignment, context release,
 * capability selection, and execution.
 */

export const AGENT_LIFECYCLE_STATUSES = ["active", "disabled", "retired"] as const;

export type AgentLifecycleStatus = (typeof AGENT_LIFECYCLE_STATUSES)[number];

export interface SpineAgentContract {
  agent_id: string;
  tenant_id: string;
  owner_id: string;
  purpose: string;
  allowed_scopes: string[];
  capability_grants: string[];
  memory_namespace: string;
  risk_policy: string;
  lifecycle_status: AgentLifecycleStatus;
  policy_version: string;
}

export type AgentContractDenial =
  | "agent_contract_required"
  | "agent_contract_invalid"
  | "agent_disabled"
  | "agent_tenant_mismatch"
  | "agent_identity_mismatch"
  | "capability_not_granted"
  | "memory_namespace_denied"
  | "scope_not_allowed";

export type AgentContractDecision =
  | { allowed: true; contract: SpineAgentContract }
  | { allowed: false; reason: AgentContractDenial };

const SHARED_MEMORY_PLANES = new Set([
  "org_memory",
  "personal_memory",
  "conversational_memory",
]);

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.every(nonEmpty)) return null;
  return value;
}

export function parseSpineAgentContract(value: unknown): SpineAgentContract | null {
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const allowedScopes = stringList(record.allowed_scopes);
  const capabilityGrants = stringList(record.capability_grants);
  const lifecycle = record.lifecycle_status;
  if (
    !nonEmpty(record.agent_id) ||
    !nonEmpty(record.tenant_id) ||
    !nonEmpty(record.owner_id) ||
    !nonEmpty(record.purpose) ||
    !allowedScopes ||
    !capabilityGrants ||
    !nonEmpty(record.memory_namespace) ||
    SHARED_MEMORY_PLANES.has(record.memory_namespace) ||
    !nonEmpty(record.risk_policy) ||
    (lifecycle !== "active" && lifecycle !== "disabled" && lifecycle !== "retired") ||
    !nonEmpty(record.policy_version)
  ) {
    return null;
  }
  return {
    agent_id: record.agent_id,
    tenant_id: record.tenant_id,
    owner_id: record.owner_id,
    purpose: record.purpose,
    allowed_scopes: allowedScopes,
    capability_grants: capabilityGrants,
    memory_namespace: record.memory_namespace,
    risk_policy: record.risk_policy,
    lifecycle_status: lifecycle,
    policy_version: record.policy_version,
  };
}

function configObject(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      return configObject(JSON.parse(value));
    } catch {
      return {};
    }
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return value as Record<string, unknown>;
}

/**
 * A contract update keeps the stored runtime settings. Keys in `patch` override
 * stored keys, and the contract is written under `spine_agent_contract`.
 */
export function mergeStoredAgentConfig(
  stored: unknown,
  patch: unknown,
  contract: SpineAgentContract
): Record<string, unknown> {
  return {
    ...configObject(stored),
    ...configObject(patch),
    spine_agent_contract: contract,
  };
}

export function contractFromRegistryMetadata(metadata: unknown): unknown {
  if (typeof metadata !== "string" || metadata.length === 0) return undefined;
  try {
    const parsed = JSON.parse(metadata) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return undefined;
    if ("spine_agent_contract" in parsed) return parsed.spine_agent_contract;
    if (typeof parsed.agent_id === "string" && typeof parsed.lifecycle_status === "string") {
      return parsed;
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function grants(list: readonly string[], requested: string): boolean {
  return list.includes("*") || list.includes(requested);
}

export function evaluateAgentContract(input: {
  contract: unknown;
  tenantId: string;
  agentId: string;
  capabilityId?: string;
  memoryNamespaces?: readonly string[];
  scope?: string;
  scopes?: readonly string[];
}): AgentContractDecision {
  if (input.contract == null) {
    return { allowed: false, reason: "agent_contract_required" };
  }
  const contract = parseSpineAgentContract(input.contract);
  if (!contract) return { allowed: false, reason: "agent_contract_invalid" };
  if (contract.tenant_id !== input.tenantId) {
    return { allowed: false, reason: "agent_tenant_mismatch" };
  }
  if (contract.agent_id !== input.agentId) {
    return { allowed: false, reason: "agent_identity_mismatch" };
  }
  if (contract.lifecycle_status !== "active") {
    return { allowed: false, reason: "agent_disabled" };
  }
  if (input.capabilityId && !grants(contract.capability_grants, input.capabilityId)) {
    return { allowed: false, reason: "capability_not_granted" };
  }
  if (input.scope && !grants(contract.allowed_scopes, input.scope)) {
    return { allowed: false, reason: "scope_not_allowed" };
  }
  if (input.scopes?.some((scope) => !grants(contract.allowed_scopes, scope))) {
    return { allowed: false, reason: "scope_not_allowed" };
  }
  if (
    input.memoryNamespaces?.some((namespace) => namespace !== contract.memory_namespace)
  ) {
    return { allowed: false, reason: "memory_namespace_denied" };
  }
  return { allowed: true, contract };
}
