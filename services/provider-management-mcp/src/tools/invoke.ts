/**
 * Provider Management MCP — Connection invocation tools.
 *
 * Proxies API calls through an established connection using Descope's
 * credential management. No tokens ever reach SpineWorkspace storage;
 * the authorizationRef acts as a handle to Descope's credential vault.
 */

import type { ProviderAdapter } from "../provider-adapter";

interface InvokeArgs {
  /** authorizationRef returned from the OAuth callback flow. */
  authorizationRef: string;
  /** HTTP method (GET, POST, PUT, PATCH, DELETE). */
  method: string;
  /** API path relative to the provider's base URL (e.g. "/user/repos"). */
  path: string;
  /** Optional request body (for POST/PUT/PATCH). */
  body?: Record<string, unknown>;
  /** Optional query parameters. */
  query?: Record<string, string>;
}

interface InvokeResult {
  status: number;
  headers: Record<string, string>;
  data: unknown;
}

/**
 * Invoke an external API through an existing connection.
 *
 * The provider adapter uses the authorizationRef to retrieve credentials
 * from Descope's backend, then makes the API call on behalf of the user.
 * The SpineWorkspace frontend never sees the raw access token.
 */
export async function handleConnInvoke(
  adapter: ProviderAdapter,
  args: unknown
): Promise<InvokeResult> {
  const { authorizationRef, method, path, body, query } = args as InvokeArgs;

  if (!authorizationRef || !method || !path) {
    throw new Error("Missing required fields: authorizationRef, method, path");
  }

  // Provider adapters with connection-proxy capability implement this.
  // For Descope, we use its outbound connection proxy endpoint.
  const result = await (adapter as any).invokeConnection?.({
    authorizationRef,
    method: method.toUpperCase(),
    path,
    body,
    query,
  });

  if (!result) {
    throw new Error(`Provider "${adapter.id}" does not support connection invocation`);
  }

  return result;
}

/**
 * Check the health of a specific connection by invoking a lightweight endpoint.
 */
export async function handleConnHealth(
  adapter: ProviderAdapter,
  args: unknown
): Promise<{ healthy: boolean; statusCode?: number; error?: string }> {
  const { authorizationRef } = args as { authorizationRef: string };
  if (!authorizationRef) {
    throw new Error("Missing authorizationRef");
  }

  try {
    // Try a lightweight API call — GET on the root or a known safe endpoint
    const result = await (adapter as any).invokeConnection?.({
      authorizationRef,
      method: "GET",
      path: "/",
    });
    return {
      healthy: result?.status >= 200 && result?.status < 500,
      statusCode: result?.status,
    };
  } catch (e: any) {
    return {
      healthy: false,
      error: e.message,
    };
  }
}
