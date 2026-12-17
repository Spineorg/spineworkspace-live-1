/**
 * Provider Management MCP — provider adapter interface.
 *
 * Each provider (Descope, Nango, Auth0, Clerk, etc.) implements this
 * interface. Hermes issues domain-level commands; the adapter translates
 * to the provider's API.
 *
 * Canonical law: Hermes never knows provider API shapes.
 */

import type {
  ProviderApp,
  ProviderConnection,
  OAuthStartResult,
  OAuthCompleteResult,
  ProviderHealth,
} from "./types";

/** Configuration for creating a new provider app. */
export interface CreateAppConfig {
  name: string;
  description?: string;
  brandName?: string;
  authorizationUrl?: string;
  tokenUrl?: string;
  scopes?: string[];
  clientId?: string;
  clientSecret?: string;
  dcrUrl?: string;
  discoveryUrl?: string;
  usePkce?: boolean;
  accessType?: string;
  /** Default redirect URI for OAuth flows (e.g. Descope proxy callback). */
  defaultRedirectUrl?: string;
  /** Callback domain registered with the external provider. */
  callbackDomain?: string;
}

/** Configuration for creating/authorizing a connection. */
export interface CreateConnectionConfig {
  appId: string;
  redirectUri?: string;
  scopes?: string[];
}

export interface ProviderAdapter {
  /** Unique provider id (e.g. "descope", "nango", "auth0"). */
  readonly id: string;
  /** Human-readable name. */
  readonly name: string;

  // ── Apps ──
  listApps(): Promise<ProviderApp[]>;
  getApp(id: string): Promise<ProviderApp>;
  createApp(config: CreateAppConfig): Promise<ProviderApp>;
  updateApp(id: string, config: Partial<CreateAppConfig>): Promise<ProviderApp>;

  // ── Connections ──
  listConnections(appId?: string): Promise<ProviderConnection[]>;
  getConnection(id: string): Promise<ProviderConnection>;
  createConnection(config: CreateConnectionConfig): Promise<ProviderConnection>;
  deleteConnection(id: string): Promise<void>;

  // ── OAuth ──
  startOAuth(appId: string, redirectUri?: string): Promise<OAuthStartResult>;
  completeOAuth(state: string, code: string): Promise<OAuthCompleteResult>;
  oAuthStatus(connectionId: string): Promise<{ status: string; connectionId?: string }>;

  // ── Health ──
  health(): Promise<ProviderHealth>;

  // ── Connection Invocation (API proxy) ──
  /**
   * Invoke an external API through this provider's connection proxy.
   * Uses the authorizationRef to retrieve credentials and proxy the call.
   * The caller never sees the raw access token.
   */
  invokeConnection?(opts: {
    authorizationRef: string;
    method: string;
    path: string;
    body?: Record<string, unknown>;
    query?: Record<string, string>;
  }): Promise<{ status: number; headers: Record<string, string>; data: unknown }>;
}
