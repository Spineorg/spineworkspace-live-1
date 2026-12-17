/**
 * Provider Management MCP — /connections/* tools.
 *
 * Hermes-internal tools for managing authorized provider connections.
 * The OAuth consent boundary is explicit (connect → human_consent_required
 * → resume).
 */

import { z } from "zod";
import type { ProviderAdapter } from "../provider-adapter";

export const ConnListSchema = z.object({
  provider_id: z.string().min(1),
  app_id: z.string().optional(),
});
export const ConnGetSchema = z.object({
  provider_id: z.string().min(1),
  connection_id: z.string().min(1),
});
export const ConnConnectSchema = z.object({
  provider_id: z.string().min(1),
  app_id: z.string().min(1),
  redirect_uri: z.string().optional(),
  scopes: z.array(z.string()).optional(),
});
export const ConnDeleteSchema = z.object({
  provider_id: z.string().min(1),
  connection_id: z.string().min(1),
});
export const ConnStatusSchema = z.object({
  provider_id: z.string().min(1),
  connection_id: z.string().min(1),
});

export async function handleConnList(adapter: ProviderAdapter, args: unknown) {
  const { app_id } = ConnListSchema.parse(args);
  const connections = await adapter.listConnections(app_id);
  return { connections };
}

export async function handleConnGet(adapter: ProviderAdapter, args: unknown) {
  const { connection_id } = ConnGetSchema.parse(args);
  const connection = await adapter.getConnection(connection_id);
  return { connection };
}

export async function handleConnConnect(adapter: ProviderAdapter, args: unknown) {
  const { provider_id: _pid, app_id, redirect_uri, scopes: _sc } = ConnConnectSchema.parse(args);
  // This may return human_consent_required — Hermes handles that.
  const result = await adapter.startOAuth(app_id, redirect_uri);
  return result;
}

export async function handleConnDelete(adapter: ProviderAdapter, args: unknown) {
  const { connection_id } = ConnDeleteSchema.parse(args);
  await adapter.deleteConnection(connection_id);
  return { success: true };
}

export async function handleConnStatus(adapter: ProviderAdapter, args: unknown) {
  const { connection_id } = ConnStatusSchema.parse(args);
  const status = await adapter.oAuthStatus(connection_id);
  return { status };
}
