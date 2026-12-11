/**
 * @spineworkspace/sdk — Platform Contracts
 *
 * The fundamental request/response contracts that all platform services implement.
 * These are the boundaries between Capability Layer, Continuity Layer, and Governance Layer.
 */

export interface PlatformContext {
  /** The user/service making the request */
  identity: {
    userId: string;
    organizationId: string;
    tenantId: string;
    apiKey?: string;
    jwt?: string;
  };

  /** Request metadata */
  request: {
    id: string;
    timestamp: number;
    version: "1.0";
  };

  /** Workspace/session context */
  workspace?: {
    workspaceId: string;
    sessionId?: string;
    parentSessionId?: string;
  };
}

export interface Capability {
  /** Unique capability ID (e.g., "salesforce:read-accounts", "slack:send-message") */
  id: string;

  /** Human-readable name */
  name: string;

  /** What this capability does */
  description: string;

  /** Which service owns this capability */
  ownerService: string;

  /** Input schema (what parameters it accepts) */
  inputSchema: Record<string, any>;

  /** Output schema (what it returns) */
  outputSchema: Record<string, any>;

  /** Tags for discovery (e.g., ["crm", "read", "contact"]) */
  tags: string[];

  /** Runtime that executes this (adk, mcp, native) */
  runtime: "adk" | "mcp" | "native" | "adx";

  /** Whether this requires human approval */
  requiresApproval: boolean;

  /** Capability version */
  version: string;

  /** Available since timestamp */
  availableSince: number;

  /** Deprecated after timestamp (if any) */
  deprecatedAfter?: number;
}

export interface CapabilityExecution {
  /** The capability to execute */
  capabilityId: string;

  /** Input parameters */
  input: Record<string, any>;

  /** Context for execution */
  context: PlatformContext;

  /** Optional: human-provided input (for HITL flows) */
  humanInput?: Record<string, any>;

  /** Optional: approved by (user ID) */
  approvedBy?: string;

  /** Execution mode */
  mode: "immediate" | "deferred" | "interactive";
}

export interface CapabilityResult {
  /** Capability execution ID */
  executionId: string;

  /** Success or failure */
  status: "success" | "failure" | "pending" | "requires_approval";

  /** Result data */
  data?: Record<string, any>;

  /** Error details (if failed) */
  error?: {
    code: string;
    message: string;
    details?: Record<string, any>;
  };

  /** Execution metadata */
  metadata: {
    duration: number;
    startedAt: number;
    completedAt?: number;
    service: string;
    runtime: string;
  };
}

export interface Memory {
  /** Memory type */
  type: "semantic" | "episodic" | "procedural" | "session";

  /** Memory ID */
  id: string;

  /** What this memory stores */
  content: Record<string, any>;

  /** When it was created/updated */
  timestamp: number;

  /** Relevance score (0-1) */
  relevance?: number;

  /** Which conversation/session it belongs to */
  sessionId?: string;

  /** TTL in milliseconds (null = permanent) */
  ttl?: number;

  /** Tags for retrieval */
  tags: string[];
}

export interface MemoryQuery {
  /** Query type */
  type: "semantic_search" | "similarity" | "tag_search" | "recent";

  /** Query text or tags */
  query: string | string[];

  /** Maximum results */
  limit: number;

  /** Minimum relevance threshold */
  minRelevance?: number;

  /** Session scope */
  sessionId?: string;

  /** Tenant scope */
  tenantId?: string;
}

export interface Proposal {
  /** Proposal ID */
  id: string;

  /** What is being proposed */
  action: string;

  /** Why it's being proposed (reasoning) */
  reasoning: string;

  /** Data/context the proposal is based on */
  data: Record<string, any>;

  /** Who proposed it */
  proposedBy: string;

  /** When it was proposed */
  proposedAt: number;

  /** Current status */
  status: "pending" | "approved" | "rejected" | "executed";

  /** Approval requirements */
  approvalRequired: {
    count: number;
    roles: string[];
  };

  /** Approvals received */
  approvals: Array<{
    userId: string;
    role: string;
    decision: "approved" | "rejected";
    comment?: string;
    timestamp: number;
  }>;

  /** Execution plan (if approved) */
  executionPlan?: {
    capabilities: CapabilityExecution[];
    sequencing: "sequential" | "parallel";
  };

  /** Result (if executed) */
  result?: CapabilityResult[];

  /** TTL */
  expiresAt?: number;
}

export interface ProposalRequest {
  /** Action to propose */
  action: string;

  /** Reasoning */
  reasoning: string;

  /** Supporting data */
  data: Record<string, any>;

  /** Execution plan preview */
  preview?: {
    capabilities: string[];
    estimatedDuration?: number;
    riskLevel?: "low" | "medium" | "high";
  };

  /** Whether to auto-execute if approved */
  autoExecute?: boolean;

  /** Context */
  context: PlatformContext;
}

export interface PlatformRequest {
  /** Request ID */
  id: string;

  /** Request type */
  type: "capability" | "memory" | "proposal" | "discovery";

  /** Context */
  context: PlatformContext;

  /** Request payload (varies by type) */
  payload: CapabilityExecution | MemoryQuery | ProposalRequest | DiscoveryQuery;

  /** Tracing/debugging */
  trace?: {
    parentRequestId?: string;
    spanId?: string;
    sampled?: boolean;
  };

  /** Deadlines */
  deadline?: number;

  /** Retry policy */
  retryPolicy?: {
    maxRetries: number;
    backoffMs: number;
  };
}

export interface PlatformResponse {
  /** Request ID (echoed back) */
  requestId: string;

  /** Response type */
  type: "capability" | "memory" | "proposal" | "discovery" | "error";

  /** Response status */
  status: "success" | "failure" | "partial" | "requires_input";

  /** Response data (varies by type) */
  data?: CapabilityResult | Memory[] | Proposal | DiscoveryResult;

  /** Error (if failed) */
  error?: {
    code: string;
    message: string;
    details?: Record<string, any>;
  };

  /** Metadata */
  metadata: {
    processingTimeMs: number;
    service: string;
    version: string;
  };

  /** For streaming responses */
  stream?: boolean;
}

export interface DiscoveryQuery {
  /** What to search for */
  query: string;

  /** Tags to filter by */
  tags?: string[];

  /** Service filter */
  service?: string;

  /** Max results */
  limit?: number;

  /** Capability status */
  available?: boolean;
}

export interface DiscoveryResult {
  /** Matching capabilities */
  capabilities: Capability[];

  /** Total count */
  total: number;

  /** Cursor for pagination */
  cursor?: string;
}

export interface Entity {
  /** Entity ID (uuid) */
  id: string;

  /** Entity type (Account, Contact, Opportunity, etc.) */
  type: string;

  /** Source system (salesforce, hubspot, etc.) */
  source: string;

  /** Entity data */
  data: Record<string, any>;

  /** Related entities */
  relations?: {
    [key: string]: string[];
  };

  /** Metadata */
  metadata: {
    createdAt: number;
    updatedAt: number;
    version: number;
  };
}

export interface Account {
  /** Account ID */
  id: string;

  /** Organization ID */
  organizationId: string;

  /** Account name */
  name: string;

  /** Account metadata */
  metadata?: Record<string, any>;

  /** Roles in this account */
  roles: string[];

  /** Permissions */
  permissions: string[];

  /** Status */
  status: "active" | "suspended" | "deleted";

  /** Created/updated timestamps */
  createdAt: number;
  updatedAt: number;
}
