/**
 * Integration Management MCP — domain types.
 *
 * Canonical types for connector lifecycle, sync orchestration,
 * webhook management, and schema intelligence.
 */

// ─── Connector ───────────────────────────────────────────────────────────────

export type ConnectorStatus = "installed" | "configured" | "active" | "disabled" | "error";

/** A registered connector integration. */
export interface Connector {
  /** Unique connector identifier. */
  id: string;
  /** Human-readable name. */
  name: string;
  /** Provider this connector connects to (e.g. "github", "salesforce", "slack"). */
  provider: string;
  /** Connector version. */
  version: string;
  /** Current status. */
  status: ConnectorStatus;
  /** Configuration key-value pairs (non-sensitive). */
  config: Record<string, unknown>;
  /** Capabilities this connector supports. */
  capabilities: ConnectorCapability[];
  /** Timestamp of last sync attempt. */
  lastSyncAt: string | null;
  /** Timestamp of last successful sync. */
  lastSuccessAt: string | null;
  /** Error message if status is "error". */
  error?: string;
  /** Tenant this connector belongs to. */
  tenantId: string;
  /** Timestamp of creation. */
  createdAt: string;
  /** Timestamp of last update. */
  updatedAt: string;
}

/** Capability a connector supports. */
export interface ConnectorCapability {
  name: string;
  version: string;
  description?: string;
  /** Whether this capability requires OAuth. */
  requiresOAuth: boolean;
  /** Provider reference for OAuth. */
  providerRef?: string;
}

// ─── Sync ────────────────────────────────────────────────────────────────────

export type SyncStatus = "pending" | "running" | "completed" | "failed" | "cancelled";

/** A sync job execution record. */
export interface SyncJob {
  /** Unique sync job identifier. */
  id: string;
  /** Connector this sync belongs to. */
  connectorId: string;
  /** Sync type: full sync or incremental. */
  type: "full" | "incremental";
  /** Current status. */
  status: SyncStatus;
  /** Number of records processed. */
  recordsProcessed: number;
  /** Number of records changed (inserted/updated/deleted). */
  recordsChanged: number;
  /** Error message if status is "failed". */
  error?: string;
  /** When the sync started. */
  startedAt: string;
  /** When the sync completed (or null if still running). */
  completedAt: string | null;
  /** Duration in milliseconds. */
  durationMs: number | null;
  /** Tenant this sync belongs to. */
  tenantId: string;
}

/** Sync trigger configuration. */
export interface SyncTrigger {
  /** Sync type. */
  type: "full" | "incremental";
  /** Schedule (cron expression or interval). */
  schedule?: string;
  /** Event that triggers this sync (e.g. "webhook:push"). */
  event?: string;
  /** Conditions that must be met. */
  conditions?: Record<string, unknown>;
}

// ─── Webhook ─────────────────────────────────────────────────────────────────

export type WebhookStatus = "active" | "paused" | "error" | "deleted";

/** A registered webhook handler. */
export interface Webhook {
  /** Unique webhook identifier. */
  id: string;
  /** Connector this webhook belongs to. */
  connectorId: string;
  /** Provider this webhook receives events from. */
  provider: string;
  /** Webhook event type (e.g. "push", "pull_request", "installation"). */
  eventType: string;
  /** URL this webhook is registered at. */
  url: string;
  /** Current status. */
  status: WebhookStatus;
  /** Secret for signature verification. */
  secret?: string;
  /** Timestamp of last event received. */
  lastEventAt: string | null;
  /** Number of events processed. */
  eventsProcessed: number;
  /** Tenant this webhook belongs to. */
  tenantId: string;
  /** Timestamp of creation. */
  createdAt: string;
}

// ─── Schema ──────────────────────────────────────────────────────────────────

/** A discovered or registered schema. */
export interface ConnectorSchema {
  /** Unique schema identifier. */
  id: string;
  /** Connector this schema belongs to. */
  connectorId: string;
  /** Entity type this schema describes (e.g. "issue", "pull_request", "contact"). */
  entityType: string;
  /** Provider's raw schema (JSON Schema or OpenAPI). */
  rawSchema: Record<string, unknown>;
  /** Canonical normalized schema. */
  canonicalSchema: Record<string, unknown>;
  /** Mapping from raw fields to canonical fields. */
  fieldMapping: Record<string, string>;
  /** Schema version. */
  version: string;
  /** Tenant this schema belongs to. */
  tenantId: string;
  /** Timestamp of discovery. */
  discoveredAt: string;
  /** Timestamp of last normalization. */
  normalizedAt: string | null;
}

// ─── Provider ────────────────────────────────────────────────────────────────

/** A provider available for connector onboarding. */
export interface Provider {
  /** Unique provider identifier. */
  id: string;
  /** Human-readable name. */
  name: string;
  /** Provider category (e.g. "crm", "project_management", "communication"). */
  category: string;
  /** Supported authentication methods. */
  authMethods: ("oauth" | "api_key" | "basic" | "bearer")[];
  /** Connector template (default config shape). */
  template: Record<string, unknown>;
  /** Capabilities this provider supports. */
  capabilities: ConnectorCapability[];
  /** Provider documentation URL. */
  docsUrl?: string;
  /** Whether this provider is available in the marketplace. */
  marketplace: boolean;
}

// ─── Host Platform Discovery (Cascade Discovery) ───────────────────────────

/** Host platform types for cascade discovery. */
export type HostPlatform = "chatgpt" | "claude" | "github" | "notion" | "coda";

/** Credentials for accessing a host platform. */
export interface HostPlatformCredentials {
  platform: HostPlatform;
  accessToken: string;
  refreshToken?: string;
  expiresAt?: number;
  scope?: string[];
  workspaceId?: string;
  teamId?: string;
}

/** A tool discovered from a host platform. */
export interface DiscoveredTool {
  /** Unique tool identifier (platform-specific). */
  id: string;
  /** Human-readable name. */
  name: string;
  /** Tool type (plugin, gpt, mcp-server, integration, etc.). */
  type: string;
  /** Category (crm, communication, productivity, etc.). */
  category: string;
  /** Description of what the tool does. */
  description?: string;
  /** Icon URL. */
  iconUrl?: string;
  /** Configuration for connecting to this tool. */
  config: Record<string, unknown>;
  /** Capabilities this tool provides. */
  capabilities: DiscoveredCapability[];
  /** Authentication type required. */
  authType: "oauth" | "api_key" | "personal_access_token";
  /** Whether the tool is currently connected/enabled. */
  isConnected: boolean;
  /** When the tool was connected. */
  connectedAt?: string;
  /** Additional metadata. */
  metadata?: Record<string, unknown>;
}

/** A capability provided by a discovered tool. */
export interface DiscoveredCapability {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
}

// ─── API Response ────────────────────────────────────────────────────────────

export interface IntegrationApiResponse<T = unknown> {
  success: boolean;
  data?: T;
  error?: string;
  meta?: {
    total?: number;
    page?: number;
    pageSize?: number;
  };
}
