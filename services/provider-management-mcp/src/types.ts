/**
 * Provider Management MCP — domain types.
 *
 * Provider-neutral domain objects used by all management tools.
 * Hermes operates on these types; provider adapters translate to/from
 * vendor-specific APIs.
 */

/** A provider-registered OAuth/SSO application. */
export interface ProviderApp {
  id: string;
  name: string;
  description?: string;
  provider: string;
  clientId?: string;
  scopes: string[];
  authorizationUrl?: string;
  tokenUrl?: string;
  defaultRedirectUrl?: string;
  callbackDomain?: string;
  createdAt: string;
  updatedAt: string;
}

/** An authorized external connection (user OAuth grant). */
export interface ProviderConnection {
  id: string;
  appId: string;
  provider: string;
  userId?: string;
  status: "active" | "expired" | "revoked" | "suspended";
  scopes: string[];
  createdAt: string;
  updatedAt: string;
}

/** Result of initiating an OAuth flow. */
export interface OAuthStartResult {
  status: "human_consent_required" | "completed";
  authorizationUrl?: string;
  resumeToken?: string;
  message: string;
}

/** Result of completing an OAuth flow. */
export interface OAuthCompleteResult {
  status: "completed" | "failed";
  connectionId?: string;
  error?: string;
}

/** Health of a provider backend. */
export interface ProviderHealth {
  provider: string;
  healthy: boolean;
  message?: string;
}

/** Provider metadata. */
export interface ProviderInfo {
  id: string;
  name: string;
  version: string;
  managedApps: number;
  activeConnections: number;
}
