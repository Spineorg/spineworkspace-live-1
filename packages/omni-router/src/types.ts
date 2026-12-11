/**
 * Omni Router — Core Types
 *
 * Provider-agnostic tool execution layer.
 * Routes any agent call → correct connector, regardless of caller.
 */

export interface AgentIdentity {
  /** Agent type: "hermes" | "twin" | "claude-code" | "codex" | "opencode" | "custom" */
  agent: string;
  /** Unique user/tenant identifier */
  userId: string;
  /** Optional session/thread identifier */
  sessionId?: string;
  /** Optional workspace/tenant identifier */
  tenantId?: string;
  /** Metadata about the calling agent */
  metadata?: Record<string, unknown>;
}

export interface ToolCall {
  /** Fully qualified tool name: "salesforce.query" | "github.list_repos" | "slack.post_message" */
  tool: string;
  /** Arguments passed to the tool */
  args: Record<string, unknown>;
  /** Identity of the calling agent */
  caller: AgentIdentity;
  /** Optional request ID for tracing */
  requestId?: string;
  /** Optional timeout in milliseconds */
  timeoutMs?: number;
  /** Optional priority for queueing */
  priority?: "low" | "normal" | "high";
}

export interface ToolResult<T = unknown> {
  /** Whether the tool call succeeded */
  success: boolean;
  /** Result data (if success) */
  data?: T;
  /** Error information (if failure) */
  error?: ToolError;
  /** Execution metadata */
  meta: ToolExecutionMeta;
}

export interface ToolError {
  /** Error code for programmatic handling */
  code: string;
  /** Human-readable error message */
  message: string;
  /** Optional details for debugging */
  details?: Record<string, unknown>;
  /** Whether the error is retryable */
  retryable: boolean;
}

export interface ToolExecutionMeta {
  /** Connector that executed the tool */
  connectorId: string;
  /** Connector provider (e.g., "salesforce", "github") */
  provider: string;
  /** Time taken in milliseconds */
  durationMs: number;
  /** Timestamp of execution */
  executedAt: string;
  /** Number of retry attempts */
  retryCount: number;
  /** Whether result came from cache */
  cached: boolean;
}

/** Connector registration for the router */
export interface ConnectorRegistration {
  /** Unique connector identifier */
  id: string;
  /** Provider name (e.g., "salesforce", "github", "slack") */
  provider: string;
  /** Display name */
  name: string;
  /** Version of the connector */
  version: string;
  /** Tool names this connector provides (e.g., ["salesforce.query", "salesforce.create_record"]) */
  tools: string[];
  /** Whether the connector is currently healthy */
  healthy: boolean;
  /** Maximum concurrent executions */
  maxConcurrency?: number;
  /** Rate limit: requests per window */
  rateLimit?: { requests: number; windowMs: number };
  /** Authentication configuration */
  authConfig: ConnectorAuthConfig;
  /** Connector-specific metadata */
  metadata?: Record<string, unknown>;
}

/** Authentication configuration for a connector */
export interface ConnectorAuthConfig {
  /** Auth type: "oauth" | "api_key" | "personal_access_token" | "none" */
  type: "oauth" | "api_key" | "personal_access_token" | "none";
  /** OAuth scopes required */
  scopes?: string[];
  /** Token refresh configuration */
  tokenRefresh?: {
    /** Endpoint to refresh tokens */
    endpoint: string;
    /** Additional headers for refresh */
    headers?: Record<string, string>;
  };
  /** API key configuration */
  apiKey?: {
    /** Header name for API key */
    headerName: string;
    /** Optional prefix (e.g., "Bearer ") */
    prefix?: string;
  };
}

/** Connector execution context — provided to connector implementations */
export interface ConnectorExecutionContext {
  /** The tool call being executed */
  call: ToolCall;
  /** Resolved user credentials for this connector */
  credentials: ConnectorCredentials;
  /** Connector registration info */
  connector: ConnectorRegistration;
  /** Shared context for the request */
  sharedContext: Record<string, unknown>;
}

/** User credentials for a specific connector */
export interface ConnectorCredentials {
  /** Credential type ("none" | "oauth" | "api_key" | "personal_access_token") */
  type?: string;
  /** Access token (OAuth) or API key */
  accessToken?: string;
  /** Refresh token (OAuth) */
  refreshToken?: string;
  /** Token expiry timestamp */
  expiresAt?: number;
  /** API key (for api_key auth) */
  apiKey?: string;
  /** Personal access token */
  personalAccessToken?: string;
  /** Additional credential fields */
  extra?: Record<string, unknown>;
}

/** Connector implementation interface */
export interface ConnectorExecutor {
  /** Execute a tool call */
  execute(ctx: ConnectorExecutionContext): Promise<ToolResult>;
  /** Validate credentials */
  validateCredentials(credentials: ConnectorCredentials): Promise<boolean>;
  /** Refresh tokens if needed */
  refreshCredentials?(credentials: ConnectorCredentials): Promise<ConnectorCredentials>;
  /** Health check */
  healthCheck?(credentials: ConnectorCredentials): Promise<boolean>;
}

/** Router configuration */
export interface OmniRouterConfig {
  /** Default timeout for tool executions (ms) */
  defaultTimeoutMs: number;
  /** Maximum retry attempts */
  maxRetries: number;
  /** Retry backoff base (ms) */
  retryBackoffMs: number;
  /** Enable request caching */
  enableCaching: boolean;
  /** Cache TTL (ms) */
  cacheTtlMs: number;
  /** Maximum concurrent executions per connector */
  defaultMaxConcurrency: number;
  /** Enable request tracing */
  enableTracing: boolean;
}

/** Router statistics */
export interface RouterStats {
  /** Total tool calls executed */
  totalCalls: number;
  /** Successful calls */
  successfulCalls: number;
  /** Failed calls */
  failedCalls: number;
  /** Average execution time (ms) */
  avgDurationMs: number;
  /** Calls by provider */
  byProvider: Record<string, { calls: number; errors: number; avgMs: number }>;
  /** Calls by tool */
  byTool: Record<string, { calls: number; errors: number; avgMs: number }>;
  /** Active executions */
  activeExecutions: number;
}

/** Active execution tracking */
export interface ActiveExecution {
  /** The tool call being executed */
  call: ToolCall;
  /** When execution started */
  startTime: number;
  /** Abort controller for cancellation */
  abortController: AbortController;
}
