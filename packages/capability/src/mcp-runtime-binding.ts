/**
 * MCP runtime binding.
 *
 * Connection Fabric is the only connection authority. It owns provider
 * identity, host versus direct source, consent, scopes, health, revocation,
 * and ConnectionBinding.
 *
 * MCP Pool owns the runtime record below: server registration, transport,
 * protocol, tool discovery, capability mapping, and a reference to a
 * ConnectionBinding. This record has no provider token fields.
 *
 * Capability availability is the join:
 *
 *   MCP tool exists
 *     + ConnectionBinding valid
 *     + workspace allowed
 *     + principal allowed
 *     + policy allowed
 */

import type { ConnectionBinding } from "./contracts";

export const MCP_RUNTIME_BINDING_CONTRACT = "mcp_runtime_binding.v1" as const;

export const CONNECTION_FABRIC_AUTHORITY = [
  "provider_identity",
  "host_or_direct_source",
  "consent",
  "scopes",
  "health",
  "revocation",
  "connection_binding",
] as const;

export const MCP_POOL_OWNS = [
  "mcp_server_registration",
  "tool_discovery",
  "runtime_health",
  "protocol_version",
  "capability_mapping",
  "runtime_availability",
  "connection_binding_reference",
  "eligible_execution_sources",
] as const;

export const MCP_POOL_DOES_NOT_OWN = [
  "provider_oauth",
  "provider_credentials",
  "duplicate_saas_connection",
  "business_authority",
  "governance_bypass",
] as const;

export type McpRuntimeTransport = "stdio" | "http" | "sse";

export type McpRuntimeHealth = "healthy" | "degraded" | "unavailable" | "unknown";

export interface McpRuntimeToolMapping {
  readonly name: string;
  readonly capabilityId: string;
}

export interface McpRuntimeBinding {
  readonly serverId: string;
  readonly endpoint: string;
  readonly transport: McpRuntimeTransport;
  readonly protocolVersion: string;
  readonly health: McpRuntimeHealth;
  readonly provider: string | null;
  readonly connectionBindingId: string | null;
  readonly tools: readonly McpRuntimeToolMapping[];
  readonly capabilities: readonly string[];
}

const TRANSPORTS = new Set<McpRuntimeTransport>(["stdio", "http", "sse"]);
const HEALTH = new Set<McpRuntimeHealth>(["healthy", "degraded", "unavailable", "unknown"]);

/** Field names and ${VAR} templates that would put a provider credential on the runtime. */
export const MCP_CREDENTIAL_FIELD =
  /(access_token|refresh_token|id_token|api[_-]?key|api[_-]?token|client_secret|password|secret|credential|authorization|bearer)/i;

const CREDENTIAL_TEMPLATE =
  /\$\{[^}]*(token|secret|password|api[_-]?key|credential)[^}]*\}/i;

export type McpRuntimeParseResult =
  | { readonly ok: true; readonly binding: McpRuntimeBinding }
  | { readonly ok: false; readonly reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function findForbiddenRuntimeFields(value: unknown, path = ""): string[] {
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => findForbiddenRuntimeFields(item, `${path}[${index}]`));
  }
  if (!isRecord(value)) {
    if (typeof value === "string" && CREDENTIAL_TEMPLATE.test(value)) {
      return [path || "$"];
    }
    return [];
  }
  const found: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    const next = path ? `${path}.${key}` : key;
    if (MCP_CREDENTIAL_FIELD.test(key)) {
      found.push(next);
      continue;
    }
    found.push(...findForbiddenRuntimeFields(child, next));
  }
  return found;
}

function parseTools(value: unknown): readonly McpRuntimeToolMapping[] | null {
  if (!Array.isArray(value)) return null;
  const tools: McpRuntimeToolMapping[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.name !== "string" || typeof item.capabilityId !== "string") {
      return null;
    }
    if (!item.name.trim() || !item.capabilityId.trim()) return null;
    tools.push(Object.freeze({ name: item.name, capabilityId: item.capabilityId }));
  }
  return Object.freeze(tools);
}

function parseStringList(value: unknown): readonly string[] | null {
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string" || !item.trim())) {
    return null;
  }
  return Object.freeze([...value]);
}

function optionalName(value: unknown): string | null | undefined {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Accept a runtime binding or reject it. Provider token fields are rejected
 * even when the rest of the record is well formed. A named provider must
 * reference a ConnectionBinding; the binding itself is not invented here.
 */
export function parseMcpRuntimeBinding(input: unknown): McpRuntimeParseResult {
  const forbidden = findForbiddenRuntimeFields(input);
  if (forbidden.length > 0) {
    return { ok: false, reason: `provider_credential_field:${forbidden.join(",")}` };
  }
  if (!isRecord(input)) return { ok: false, reason: "binding_not_object" };

  const serverId = input.serverId ?? input.server_id;
  const endpoint = input.endpoint;
  const transport = input.transport;
  const protocolVersion = input.protocolVersion ?? input.protocol_version;
  const health = input.health;
  if (typeof serverId !== "string" || !serverId.trim()) return { ok: false, reason: "server_id_required" };
  if (typeof endpoint !== "string" || !endpoint.trim()) return { ok: false, reason: "endpoint_required" };
  if (typeof transport !== "string" || !TRANSPORTS.has(transport as McpRuntimeTransport)) {
    return { ok: false, reason: "transport_invalid" };
  }
  if (typeof protocolVersion !== "string" || !protocolVersion.trim()) {
    return { ok: false, reason: "protocol_version_required" };
  }
  if (typeof health !== "string" || !HEALTH.has(health as McpRuntimeHealth)) {
    return { ok: false, reason: "health_invalid" };
  }

  const provider = optionalName(input.provider);
  const connectionBindingId = optionalName(input.connectionBindingId ?? input.connection_binding_id);
  if (provider === undefined || connectionBindingId === undefined) {
    return { ok: false, reason: "binding_reference_invalid" };
  }
  if (provider && !connectionBindingId) {
    return { ok: false, reason: "provider_requires_connection_binding" };
  }

  const tools = parseTools(input.tools ?? []);
  const capabilities = parseStringList(input.capabilities ?? []);
  if (!tools || !capabilities) return { ok: false, reason: "tools_invalid" };

  return {
    ok: true,
    binding: Object.freeze({
      serverId: serverId.trim(),
      endpoint: endpoint.trim(),
      transport: transport as McpRuntimeTransport,
      protocolVersion: protocolVersion.trim(),
      health: health as McpRuntimeHealth,
      provider,
      connectionBindingId,
      tools,
      capabilities,
    }),
  };
}

export type McpAvailabilityReason =
  | "tool_missing"
  | "binding_missing"
  | "binding_mismatch"
  | "binding_revoked"
  | "binding_expired"
  | "binding_inactive"
  | "binding_unhealthy"
  | "workspace_denied"
  | "principal_denied"
  | "policy_denied";

export type McpAvailability =
  | {
      readonly available: true;
      readonly connectionBindingId: string | null;
      readonly capabilityId: string;
      readonly serverId: string;
    }
  | { readonly available: false; readonly reason: McpAvailabilityReason };

function bindingExpired(binding: ConnectionBinding, now: Date): boolean {
  if (!binding.expiresAt) return false;
  const expires = Date.parse(binding.expiresAt);
  return Number.isNaN(expires) || expires <= now.getTime();
}

export function bindingUnavailableReason(
  binding: ConnectionBinding,
  now: Date = new Date()
): McpAvailabilityReason | null {
  if (binding.authorizationStatus === "revoked") return "binding_revoked";
  if (binding.authorizationStatus === "expired" || bindingExpired(binding, now)) return "binding_expired";
  if (binding.authorizationStatus !== "active") return "binding_inactive";
  if (binding.health === "unavailable") return "binding_unhealthy";
  return null;
}

export function evaluateMcpCapabilityAvailability(input: {
  readonly toolName: string;
  readonly runtime: McpRuntimeBinding;
  readonly binding: ConnectionBinding | undefined;
  readonly workspaceId: string;
  readonly tenantId?: string;
  readonly principalAllowed: boolean;
  readonly policyAllowed: boolean;
  readonly now?: Date;
}): McpAvailability {
  const tool = input.runtime.tools.find((candidate) => candidate.name === input.toolName);
  if (!tool) return { available: false, reason: "tool_missing" };

  const providerBacked = Boolean(input.runtime.provider || input.runtime.connectionBindingId);
  if (!providerBacked) {
    if (!input.principalAllowed) return { available: false, reason: "principal_denied" };
    if (!input.policyAllowed) return { available: false, reason: "policy_denied" };
    return {
      available: true,
      connectionBindingId: null,
      capabilityId: tool.capabilityId,
      serverId: input.runtime.serverId,
    };
  }

  if (!input.binding) return { available: false, reason: "binding_missing" };
  if (input.runtime.connectionBindingId !== input.binding.id) {
    return { available: false, reason: "binding_mismatch" };
  }
  const bindingReason = bindingUnavailableReason(input.binding, input.now);
  if (bindingReason) return { available: false, reason: bindingReason };
  if (
    input.binding.workspaceId !== input.workspaceId ||
    (input.tenantId !== undefined && input.binding.tenantId !== input.tenantId)
  ) {
    return { available: false, reason: "workspace_denied" };
  }
  if (!input.principalAllowed) return { available: false, reason: "principal_denied" };
  if (!input.policyAllowed) return { available: false, reason: "policy_denied" };

  return {
    available: true,
    connectionBindingId: input.binding.id,
    capabilityId: tool.capabilityId,
    serverId: input.runtime.serverId,
  };
}

export type ConnectionSourceChoice =
  | { readonly origin: "host"; readonly binding: ConnectionBinding }
  | { readonly origin: "direct"; readonly binding: ConnectionBinding }
  | {
      readonly origin: "none";
      readonly reason: "host_authorization_terminal";
      readonly binding: ConnectionBinding;
    }
  | { readonly origin: "none"; readonly reason: "no_connection" };

/**
 * Host-connected first. An existing host binding that is not usable is
 * terminal: resolution does not fall through to a SpineWorkspace direct
 * connection. Direct OAuth is eligible only when no host binding exists.
 */
export function selectConnectionSource(input: {
  readonly hostBinding?: ConnectionBinding;
  readonly directBinding?: ConnectionBinding;
  readonly now?: Date;
}): ConnectionSourceChoice {
  if (input.hostBinding) {
    const reason = bindingUnavailableReason(input.hostBinding, input.now);
    if (!reason) return { origin: "host", binding: input.hostBinding };
    return { origin: "none", reason: "host_authorization_terminal", binding: input.hostBinding };
  }
  if (input.directBinding && !bindingUnavailableReason(input.directBinding, input.now)) {
    return { origin: "direct", binding: input.directBinding };
  }
  return { origin: "none", reason: "no_connection" };
}

/**
 * Join a discovered host or direct binding to an MCP runtime.
 * Revoking the chosen binding removes capability availability immediately.
 */
export function resolveMcpProviderCapability(input: {
  readonly toolName: string;
  readonly runtime: McpRuntimeBinding;
  readonly hostBinding?: ConnectionBinding;
  readonly directBinding?: ConnectionBinding;
  readonly workspaceId: string;
  readonly tenantId?: string;
  readonly principalAllowed: boolean;
  readonly policyAllowed: boolean;
  readonly now?: Date;
}): McpAvailability {
  const tool = input.runtime.tools.find((candidate) => candidate.name === input.toolName);
  if (!tool) return { available: false, reason: "tool_missing" };

  if (!input.runtime.provider && !input.runtime.connectionBindingId) {
    return evaluateMcpCapabilityAvailability({ ...input, binding: undefined });
  }

  const choice = selectConnectionSource(input);
  if (choice.origin === "none") {
    if (choice.reason === "no_connection") return { available: false, reason: "binding_missing" };
    const reason = bindingUnavailableReason(choice.binding, input.now);
    return { available: false, reason: reason ?? "binding_inactive" };
  }

  return evaluateMcpCapabilityAvailability({ ...input, binding: choice.binding });
}

export type McpFieldDisposition = "keep" | "migrate" | "delete";

export interface McpFieldClassification {
  readonly path: string;
  readonly disposition: McpFieldDisposition;
  readonly reason: string;
}

const MIGRATE_KEYS = new Set([
  "auth",
  "auth_type",
  "oauth",
  "scopes",
  "granted_scopes",
  "grantedscopes",
  "config",
  "provider",
]);

function classifyValue(key: string, value: unknown): { disposition: McpFieldDisposition; reason: string } {
  if (MCP_CREDENTIAL_FIELD.test(key) || (typeof value === "string" && CREDENTIAL_TEMPLATE.test(value))) {
    return {
      disposition: "delete",
      reason: "Provider credential material is not an MCP runtime field.",
    };
  }
  if (MIGRATE_KEYS.has(key.toLowerCase())) {
    return {
      disposition: "migrate",
      reason: "Provider auth and identity move to ConnectionBinding. The runtime keeps a reference only.",
    };
  }
  return {
    disposition: "keep",
    reason: "Runtime or session metadata stays with MCP Pool.",
  };
}

export function classifyMcpConnectionRecord(record: unknown, path = ""): McpFieldClassification[] {
  if (Array.isArray(record)) {
    return record.flatMap((item, index) => classifyMcpConnectionRecord(item, `${path}[${index}]`));
  }
  if (!isRecord(record)) return [];
  const found: McpFieldClassification[] = [];
  for (const [key, value] of Object.entries(record)) {
    const next = path ? `${path}.${key}` : key;
    const decision = classifyValue(key, value);
    found.push({ path: next, disposition: decision.disposition, reason: decision.reason });
    if (decision.disposition !== "delete") {
      found.push(...classifyMcpConnectionRecord(value, next));
    }
  }
  return found;
}

export interface McpConnectionMigration {
  readonly classifications: readonly McpFieldClassification[];
  readonly runtime: McpRuntimeBinding | null;
  readonly rejection: string | null;
  readonly deleteCandidates: readonly string[];
  /** Migration never deletes the source record. Removal waits on validation. */
  readonly removed: false;
}

function runtimeHealth(value: unknown): McpRuntimeHealth {
  if (value === "healthy" || value === "degraded" || value === "unavailable" || value === "unknown") {
    return value;
  }
  if (value === "down" || value === "error") return "unavailable";
  return "unknown";
}

function runtimeTransport(value: unknown): McpRuntimeTransport {
  if (value === "stdio" || value === "http" || value === "sse") return value;
  if (isRecord(value) && (value.type === "stdio" || value.type === "http" || value.type === "sse")) {
    return value.type;
  }
  return "http";
}

/**
 * Classify a current MCP connection and produce a token-free runtime
 * reference. The source record is left in place.
 */
export function planMcpConnectionMigration(record: Record<string, unknown>): McpConnectionMigration {
  const classifications = classifyMcpConnectionRecord(record);
  const deleteCandidates = classifications
    .filter((item) => item.disposition === "delete")
    .map((item) => item.path);
  const serverId = record.serverId ?? record.server_id ?? record.id ?? record.connector_id;
  const endpoint = record.endpoint ?? record.url ?? "unspecified";
  const parsed = parseMcpRuntimeBinding({
    serverId,
    endpoint,
    transport: runtimeTransport(record.transport),
    protocolVersion: record.protocolVersion ?? record.protocol_version ?? "unspecified",
    health: runtimeHealth(record.health),
    provider: typeof record.provider === "string" ? record.provider : null,
    connectionBindingId: record.connectionBindingId ?? record.connection_binding_id ?? null,
    tools: Array.isArray(record.tools) ? record.tools : [],
    capabilities: Array.isArray(record.capabilities) ? record.capabilities : [],
  });
  if ("reason" in parsed) {
    return Object.freeze({
      classifications,
      runtime: null,
      rejection: parsed.reason,
      deleteCandidates,
      removed: false,
    });
  }
  return Object.freeze({
    classifications,
    runtime: parsed.binding,
    rejection: null,
    deleteCandidates,
    removed: false,
  });
}
