/**
 * Spine Entity — Capability.
 *
 * A registered capability exposed by an MCP service.
 * This is the canonical representation of what the Pool indexes.
 */

/** A canonical Capability entity. */
export interface Capability {
  /** Tenant this capability belongs to. */
  tenantId: string;
  /** Unique identifier (e.g. "cap_provider-management_connections.list"). */
  id: string;
  /** Fully-qualified name (e.g. "connections.list"). */
  name: string;
  /** Namespace (e.g. "provider-management", "integration-management"). */
  namespace: string;
  /** Semver version. */
  version: string;
  /** Provider/MCP that implements this capability. */
  provider: string;
  /** Description. */
  description: string;
  /** JSON Schema for inputs. */
  inputs: Record<string, unknown>;
  /** JSON Schema for outputs. */
  outputs: Record<string, unknown>;
  /** Governance policies attached to this capability. */
  policies: CapabilityPolicy[];
  /** Whether this capability is enabled. */
  enabled: boolean;
  /** Service binding name for invocation. */
  targetBinding: string;
  /** Timestamp of registration. */
  registeredAt: string;
  /** Timestamp of last invocation. */
  lastInvokedAt: string | null;
}

/** A governance policy attached to a capability. */
export interface CapabilityPolicy {
  id: string;
  type: "approval" | "rate_limit" | "scope" | "custom";
  config: Record<string, unknown>;
}

/** Create a new Capability with defaults. */
export function createCapability(
  overrides: Partial<Capability> & {
    id: string;
    name: string;
    namespace: string;
    version: string;
    provider: string;
    description: string;
    targetBinding: string;
    tenantId: string;
  }
): Capability {
  return {
    inputs: {},
    outputs: {},
    policies: [],
    enabled: true,
    registeredAt: new Date().toISOString(),
    lastInvokedAt: null,
    ...overrides,
  };
}
