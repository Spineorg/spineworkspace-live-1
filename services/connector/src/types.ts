/**
 * Connector Service Types
 */

export interface Env {
  DATABASE_URL: string;
  // SUPABASE_* retained in Env for loader sub-worker compatibility (pipeline adaptive schema fallback).
  // Per DECISION 22 the connectors token store + tenant_spine_config use D1 (EDGE_DB).
  // Full removal tracked as part of broader de-Supabase migration.
  FORTRESS_DATABASE_URL?: string;
  FORTRESS_DATABASE_AUTH_TOKEN?: string;
  TOKEN_ENCRYPTION_KEY?: string;
  NANGO_SECRET_KEY?: string;
  GATEWAY_CONNECTOR_AUTH_SECRET?: string;
  HUBSPOT_PERSONAL_NANGO_INTEGRATION_ID?: string;
  MANAGED_CONNECTION_ENVIRONMENT?: string;
  NANGO_WEBHOOK_SECRET?: string;
  NANGO_BASE_URL?: string; // for nango dev local server
  /** Composio project key (secret). Per-user managed connections, ADR-2026-11-15-01. */
  COMPOSIO_API_KEY?: string;
  /** Override for tests only; defaults to https://backend.composio.dev/api/v3.1. */
  COMPOSIO_BASE_URL?: string;
  /** HTTPS page a user returns to after a Composio Connect Link (Platform Integration Manager). */
  COMPOSIO_CALLBACK_URL?: string;
  /** Shared by connector-sync, connector and loader for internal sync calls. */
  SERVICE_SECRET?: string;
  PIPELINE_QUEUE: Queue;
  KNOWLEDGE_QUEUE?: Queue;
  MCP_IDEMPOTENCY?: KVNamespace;
  CONNECTOR_STATUS?: KVNamespace;
  EDGE_DB?: D1Database;
  FILES?: R2Bucket;
  KNOWLEDGE?: Fetcher;
  CONNECTOR_SYNC?: Fetcher;
  ENVIRONMENT?: string;
  /** @deprecated */
  SPINE?: ServiceBinding;
  /** @deprecated use loader routes directly */
  LOADER?: ServiceBinding;
}

export interface ServiceBinding {
  fetch(request: Request): Promise<Response>;
}

export interface ConnectorConfig {
  entityTypes: string[];
  flowType: "A" | "B" | "C";
  enabled: boolean;
}

export interface TenantSpineConfig {
  tenantId: string;
  domains: string[];
  industry?: string;
  schemaVersion: string;
  allowedEntityTypes: string[];
  connectorConfigs: Record<string, ConnectorConfig>;
  connectedConnectors?: string[];
  depthMatrixSnapshot?: Record<string, any>;
}
