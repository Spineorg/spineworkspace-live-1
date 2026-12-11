/**
 * Provider Base — canonical provider contract.
 *
 * Every integration in SpineWorkspace MUST implement this interface.
 * Providers are not just ETL connectors; they are schema-contributing
 * first-class citizens of the Spine. They declare their entities,
 * capabilities, auth strategy, and health contract up front.
 */

export type ProviderId = string;
export type TenantId = string;

export type AuthStrategy = "oauth2" | "oauth1" | "api_key" | "basic" | "bearer" | "mtls" | "custom";

export interface ProviderAuthConfig {
  strategy: AuthStrategy;
  scopes?: string[];
  clientIdEnv?: string;
  clientSecretEnv?: string;
  tokenUrl?: string;
  authorizeUrl?: string;
  headers?: Record<string, string>;
  refreshable?: boolean;
}

export interface ProviderCapability {
  id: string;
  name: string;
  version: string;
  summary: string;
}

export interface EntityField {
  name: string;
  spineType: "text" | "integer" | "real" | "blob" | "timestamp" | "json";
  providerType: string;
  required: boolean;
  unique?: boolean;
  defaultValue?: string;
}

export interface ProviderEntitySchema {
  entity: string;
  fields: EntityField[];
  primaryKey?: string[];
  indexes?: Array<{ name: string; fields: string[]; unique?: boolean }>;
  relations?: Array<{
    from: string;
    to: string;
    type: "one" | "many";
    foreignKey?: string;
  }>;
}

export interface ProviderHealth {
  status: "healthy" | "degraded" | "down";
  latencyMs?: number;
  checkedAt: string;
  detail?: string;
}

export interface ProviderContext {
  tenantId: TenantId;
  connectionId: string;
  credentials: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

export interface ListEntitiesInput {
  context: ProviderContext;
  entity: string;
  cursor?: string;
  limit?: number;
  filter?: Record<string, unknown>;
  since?: string;
}

export interface ListEntitiesResult {
  items: Array<Record<string, unknown>>;
  nextCursor?: string;
  schemaVersion?: string;
  hasMore?: boolean;
}

export interface InvokeInput {
  context: ProviderContext;
  capability: string;
  payload: Record<string, unknown>;
}

export interface InvokeResult {
  ok: boolean;
  status?: number;
  data?: unknown;
  error?: {
    code: string;
    message: string;
    providerError?: Record<string, unknown>;
  };
  trace?: {
    requestId: string;
    startedAt: string;
    finishedAt: string;
  };
}

export interface Provider {
  readonly id: ProviderId;
  readonly version: string;
  readonly capabilities: ProviderCapability[];
  readonly auth: ProviderAuthConfig;
  health(): Promise<ProviderHealth>;
  listEntities(input: ListEntitiesInput): Promise<ListEntitiesResult>;
  invoke(input: InvokeInput): Promise<InvokeResult>;
  normalizeEntity?(entity: string, payload: Record<string, unknown>): Record<string, unknown>;
  close?(context: ProviderContext): Promise<void>;
}

export interface DataProvider extends Provider {
  readonly schemas: ProviderEntitySchema[];
}

export interface ProviderRegistration {
  provider: Provider;
}
