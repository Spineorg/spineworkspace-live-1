/**
 * Provider Management MCP — /oauth/* tools.
 *
 * OAuth flow management: start (returns consent URL), callback (complete
 * flow), status (poll connection readiness).
 */

import { z } from "zod";
import type { ProviderAdapter } from "../provider-adapter";

export const OAuthStartSchema = z.object({
  provider_id: z.string().min(1),
  app_id: z.string().min(1),
  redirect_uri: z.string().optional(),
});
export const OAuthCallbackSchema = z.object({
  provider_id: z.string().min(1),
  state: z.string().min(1),
  code: z.string().min(1),
});
export const OAuthStatusSchema = z.object({
  provider_id: z.string().min(1),
  connection_id: z.string().min(1),
});

export async function handleOAuthStart(adapter: ProviderAdapter, args: unknown) {
  const { app_id, redirect_uri } = OAuthStartSchema.parse(args);
  return adapter.startOAuth(app_id, redirect_uri);
}

export async function handleOAuthCallback(adapter: ProviderAdapter, args: unknown) {
  const { state, code } = OAuthCallbackSchema.parse(args);
  return adapter.completeOAuth(state, code);
}

export async function handleOAuthStatus(adapter: ProviderAdapter, args: unknown) {
  const { connection_id } = OAuthStatusSchema.parse(args);
  return adapter.oAuthStatus(connection_id);
}
