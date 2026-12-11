/**
 * Capability Contract — Capability Matrix
 *
 * Version: 1.0.0
 */

export interface CapabilityContract {
  /** Capability identifier */
  capabilityId: string;

  /** Capability schema version */
  capabilityVersion: string;

  /** Human-readable name */
  name: string;

  /** Description */
  description?: string;

  /** Capability category */
  category: CapabilityCategory;

  /** Required authority level */
  requiredAuthority: "user" | "manager" | "admin" | "human_approval";

  /** Whether governance approval is required */
  governanceRequired: boolean;

  /** Input schema (JSON Schema) */
  inputSchema?: Record<string, unknown>;

  /** Output schema (JSON Schema) */
  outputSchema?: Record<string, unknown>;

  /** Idempotency support */
  idempotent: boolean;

  /** Execution mode */
  executionMode: "synchronous" | "asynchronous" | "streaming";

  /** Expected duration hint */
  estimatedDurationMs?: number;

  /** Supported capabilities this composes */
  composedCapabilities?: string[];
}

export type CapabilityCategory =
  | "integration"
  | "activation"
  | "discovery"
  | "sync"
  | "governance"
  | "automation"
  | "pipeline"
  | "mcp"
  | "ai"
  | "knowledge"
  | "memory"
  | "continuity"
  | "projection"
  | "security"
  | "admin";

export interface CapabilityBinding {
  capabilityId: string;
  capabilityVersion: string;
  implementationId: string;
  provider: string;
  config?: Record<string, unknown>;
  enabled: boolean;
}

export interface CapabilityRequirement {
  capabilityId: string;
  requiredVersion?: string;
  minVersion?: string;
  maxVersion?: string;
}

export interface CapabilityRoleMatrix {
  roleId: string;
  capabilityId: string;
  allowed: boolean;
  conditions?: Record<string, unknown>;
}

export interface CapabilityConnectorMatrix {
  connectorId: string;
  capabilityId: string;
  supported: boolean;
  config?: Record<string, unknown>;
}

export interface CapabilityPolicyMatrix {
  policyId: string;
  capabilityId: string;
  effect: "allow" | "deny" | "require_approval";
  conditions?: Record<string, unknown>;
}

/**
 * PlatformCapability — The central abstraction that connects everything.
 * Answers: Who can do what, using which provider, against which object,
 * in which environment, through which channel, under which policy.
 */
export interface PlatformCapability {
  id: string;
  name: string;
  description: string;

  subjectTypes: string[];
  operation: string;

  providers: CapabilityProvider[];

  channels: {
    web: boolean;
    platform: boolean;
    plugin: boolean;
    mcp: boolean;
    agent: boolean;
    automation: boolean;
    sdk: boolean;
    api: boolean;
  };

  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;

  permissions: string[];
  requiredScopes: string[];

  governance: {
    risk: "low" | "medium" | "high" | "critical";
    approvalPolicy?: string;
    auditRequired: boolean;
  };

  spine: {
    entityType?: string;
    reconciliationMode?: "none" | "read" | "write" | "bidirectional";
  };
}

export interface CapabilityProvider {
  id: string;
  name: string;
  type: "connector" | "agent" | "mcp" | "internal";
  status: "active" | "deprecated" | "experimental";
  config?: Record<string, unknown>;
}

/**
 * ApplicationManifest — Each application registers with the ecosystem.
 */
export interface SpineWorkspaceApplicationManifest {
  appId: string;
  name: string;
  audience: string;

  origins: string[];
  environments: string[];

  requestedPermissions: string[];
  requestedCapabilities: string[];

  routes?: ApplicationRoute[];
  contextualActions?: ContextualActionRegistration[];

  webhooks?: WebhookRegistration[];
  eventSubscriptions?: string[];

  mcp?: {
    servers?: string[];
    resources?: string[];
    tools?: string[];
  };
}

export interface ApplicationRoute {
  path: string;
  label: string;
  icon?: string;
  requiredCapabilities?: string[];
}

export interface ContextualActionRegistration {
  actionId: string;
  name: string;
  description: string;
  subjectTypes: string[];
  requiredCapabilities: string[];
}

export interface WebhookRegistration {
  event: string;
  url: string;
  secret?: string;
}
