/**
 * Host Capability Contract
 *
 * Defines what every host must exhibit to participate in the
 * SpineWorkspace connected runtime. Every host independently usable,
 * but all participate in the same governed environment.
 *
 * Shared services (Loader, Normalizer, Pipeline, Spine, Governance,
 * Memory) are NOT reimplemented per host. Hosts contribute observations
 * and execute through the shared runtime.
 *
 * Four diagrams describe the common operating lifecycle:
 * 1. Workspace initialization (Entry → One Access → Activation → Workspace)
 * 2. Data governance pipeline (Loader → Normalizer → Pipeline → Spine)
 * 3. Work allocation (Deterministic / Human Judgment / Delegated AI)
 * 4. Execution governance (Capability → Governance → Hermes → Reconciliation)
 *
 * Every host participates in ALL four.
 */

// ─── Host Identity ──────────────────────────────────────────────────────────

export interface HostIdentity {
  /** Unique host identifier (e.g., "claude-code", "devin", "chatgpt") */
  hostId: string;
  /** Host type classification */
  hostType: "ai-agent" | "coding-agent" | "communication" | "platform" | "custom";
  /** Instance/session identifier */
  instanceId?: string;
  /** Human-readable display name */
  displayName?: string;
}

// ─── Host Capability Profile ────────────────────────────────────────────────

export interface HostCapabilityProfile {
  identity: HostIdentity;

  /**
   * Identity / binding — authenticate and bind to tenant/workspace.
   * The host must identify itself, its authorized principal, and
   * operate only within resolved tenant/workspace authority.
   */
  identityBinding: {
    authenticated: boolean;
    principalRef?: string;
    tenantRef?: string;
    workspaceRef?: string;
    membershipRef?: string;
    roles?: string[];
  };

  /**
   * Discovery — report available MCPs, tools, plugins, providers,
   * and external accounts. The host contributes to the ecosystem
   * discovery without copying credentials.
   */
  discovery: {
    /** Can discover MCP servers */
    mcpServers: boolean;
    /** Can discover plugins/extensions */
    plugins: boolean;
    /** Can discover tools */
    tools: boolean;
    /** Can discover connected providers/accounts */
    connections: boolean;
    /** Can discover repositories/projects */
    resources: boolean;
    /** Discovered items (populated after discovery) */
    discoveredItems?: DiscoveredHostItem[];
  };

  /**
   * Spine access — consume authorized Spine Tools and Business Context.
   * The host reads from Spine; it does not maintain its own copy.
   */
  spine: {
    /** Which of the 24 canonical Spine Tools this host can invoke */
    tools: string[];
    /** Can read Business Context (goals, KPIs, priorities) */
    contextRead: boolean;
    /** Can read canonical Work objects */
    workRead: boolean;
    /** Can read evidence and source references */
    evidenceRead: boolean;
    /** Can contribute governed observations through Loader→Normalizer→Pipeline */
    governedIngest: boolean;
  };

  /**
   * Work continuity — read and continue canonical Work IDs.
   * The host resumes Work by ID, not by copying context.
   */
  continuity: {
    /** Can resume a Work object by ID */
    workResume: boolean;
    /** Can resume active context */
    contextResume: boolean;
    /** Can read changes since last observation */
    changeRead: boolean;
    /** Can read continuity chain */
    continuityRead: boolean;
  };

  /**
   * Context assembly — obtain the permitted active context required
   * for Work. Context comes from Spine, not from the host's memory.
   */
  contextAssembly: {
    /** Can receive assembled context bundle */
    receiveContext: boolean;
    /** Can request context for specific Work */
    requestWorkContext: boolean;
    /** Can request domain-specific context */
    requestDomainContext: boolean;
  };

  /**
   * Agent/MCP interaction — invoke MCP capabilities and accept
   * bounded handoffs. The host participates in the capability fabric.
   */
  mcpInteraction: {
    /** Can invoke MCP capabilities */
    mcpInvocation: boolean;
    /** Can accept bounded handoffs from other hosts */
    handoffReceive: boolean;
    /** Can send bounded handoffs to other hosts */
    handoffSend: boolean;
    /** Can request consultation from other hosts */
    consultation: boolean;
    /** Available MCP routes this host can reach */
    availableMcpRoutes?: string[];
  };

  /**
   * Capability advertisement — declare what the host can actually perform.
   * This is semantic, not provider-specific.
   */
  capabilities: {
    /** Semantic capability IDs this host can execute */
    advertisedCapabilities: string[];
    /** Can execute governed immutable plans */
    governedExecution: boolean;
    /** Can execute read-class operations (auto-approvable) */
    readOnlyExecution: boolean;
    /** Can execute write-class operations (requires approval) */
    writeExecution: boolean;
  };

  /**
   * Execution — execute only an authorized immutable plan.
   * The host executes what was authorized, nothing more.
   */
  execution: {
    /** Can execute through its existing connections */
    nativeExecution: boolean;
    /** Can execute through MCP/tool delegation */
    delegatedExecution: boolean;
    /** Can return execution receipts */
    receiptReturn: boolean;
    /** Can return evidence and source references */
    evidenceReturn: boolean;
  };

  /**
   * Observation — permit post-action source observation/readback.
   * The host allows independent verification of execution effects.
   */
  observation: {
    /** Can observe source system state after execution */
    sourceReadback: boolean;
    /** Can contribute observations to Loader */
    observationIngress: boolean;
    /** Can report expected-vs-observed comparison */
    reconciliationParticipation: boolean;
  };

  /**
   * Memory contribution — submit bounded memory candidates.
   * Never publish directly. Triage classifies; Governance decides;
   * Pipeline promotes.
   */
  memory: {
    /** Can submit memory candidates */
    candidateSubmission: boolean;
    /** Can receive promoted memory */
    memoryRead: boolean;
  };

  /**
   * Health — truthfully expose available/degraded/revoked/unavailable state.
   */
  health: {
    state: "healthy" | "degraded" | "unavailable" | "revoked";
    lastChecked?: string;
    details?: string;
  };
}

// ─── Supporting Types ───────────────────────────────────────────────────────

export interface DiscoveredHostItem {
  id: string;
  name: string;
  type: "mcp-server" | "plugin" | "tool" | "connection" | "resource";
  category?: string;
  description?: string;
  status: "available" | "configured" | "authenticated" | "degraded" | "unavailable";
  capabilities?: string[];
}

// ─── Host Conformance Certification ─────────────────────────────────────────

export interface HostConformanceResult {
  hostId: string;
  certifiedAt: string;
  overallStatus: "conformant" | "partial" | "non-conformant";

  checks: ConformanceCheck[];

  /** Summary of what this host can/cannot do */
  summary: {
    canReadSpine: boolean;
    canResumeWork: boolean;
    canReceiveHandoff: boolean;
    canSendHandoff: boolean;
    canExecuteGoverned: boolean;
    canReturnEvidence: boolean;
    canObserveSource: boolean;
    canParticipateReconciliation: boolean;
  };
}

export interface ConformanceCheck {
  name: string;
  category: "identity" | "discovery" | "spine" | "continuity" | "context" |
    "mcp" | "capabilities" | "execution" | "observation" | "memory" | "health";
  status: "pass" | "fail" | "skip" | "warn";
  detail?: string;
  evidence?: string;
}

// ─── Host Conformance Matrix ────────────────────────────────────────────────

/**
 * Expected conformance for each supported host.
 * A host does NOT have to expose the same provider capabilities.
 * It DOES need to implement the same SpineWorkspace participation contract.
 */
export const HOST_CONFORMANCE_MATRIX: Record<string, Partial<HostCapabilityProfile>> = {
  "claude-code": {
    identity: { hostId: "claude-code", hostType: "ai-agent" },
    spine: { tools: [], contextRead: true, workRead: true, evidenceRead: true, governedIngest: true },
    continuity: { workResume: true, contextResume: true, changeRead: true, continuityRead: true },
    capabilities: { advertisedCapabilities: [], governedExecution: true, readOnlyExecution: true, writeExecution: true },
    health: { state: "healthy" },
  },
  "devin": {
    identity: { hostId: "devin", hostType: "coding-agent" },
    spine: { tools: [], contextRead: true, workRead: true, evidenceRead: true, governedIngest: true },
    continuity: { workResume: true, contextResume: true, changeRead: true, continuityRead: true },
    capabilities: { advertisedCapabilities: [], governedExecution: true, readOnlyExecution: true, writeExecution: true },
    health: { state: "healthy" },
  },
  "chatgpt": {
    identity: { hostId: "chatgpt", hostType: "ai-agent" },
    spine: { tools: [], contextRead: true, workRead: true, evidenceRead: true, governedIngest: true },
    continuity: { workResume: true, contextResume: true, changeRead: true, continuityRead: true },
    capabilities: { advertisedCapabilities: [], governedExecution: false, readOnlyExecution: true, writeExecution: false },
    health: { state: "healthy" },
  },
  "jules": {
    identity: { hostId: "jules", hostType: "coding-agent" },
    spine: { tools: [], contextRead: true, workRead: true, evidenceRead: true, governedIngest: true },
    continuity: { workResume: true, contextResume: true, changeRead: true, continuityRead: true },
    capabilities: { advertisedCapabilities: [], governedExecution: true, readOnlyExecution: true, writeExecution: true },
    health: { state: "healthy" },
  },
  "codex": {
    identity: { hostId: "codex", hostType: "coding-agent" },
    spine: { tools: [], contextRead: true, workRead: true, evidenceRead: true, governedIngest: true },
    continuity: { workResume: true, contextResume: true, changeRead: true, continuityRead: true },
    capabilities: { advertisedCapabilities: [], governedExecution: true, readOnlyExecution: true, writeExecution: true },
    health: { state: "healthy" },
  },
  "opencode": {
    identity: { hostId: "opencode", hostType: "coding-agent" },
    spine: { tools: [], contextRead: true, workRead: true, evidenceRead: true, governedIngest: true },
    continuity: { workResume: true, contextResume: true, changeRead: true, continuityRead: true },
    capabilities: { advertisedCapabilities: [], governedExecution: true, readOnlyExecution: true, writeExecution: true },
    health: { state: "healthy" },
  },
};
