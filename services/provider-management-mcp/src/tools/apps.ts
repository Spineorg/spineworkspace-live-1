/**
 * Provider Management MCP — /apps/* tools.
 *
 * Hermes-internal tools for managing provider-registered applications.
 */

import { z } from "zod";
import type { ProviderAdapter } from "../provider-adapter";

export const AppsListSchema = z.object({ provider_id: z.string().min(1) });
export const AppsGetSchema = z.object({
  provider_id: z.string().min(1),
  app_id: z.string().min(1),
});
export const AppsCreateSchema = z.object({
  provider_id: z.string().min(1),
  name: z.string().min(1),
  description: z.string().optional(),
  authorization_url: z.string().optional(),
  token_url: z.string().optional(),
  scopes: z.array(z.string()).optional(),
  use_pkce: z.boolean().optional(),
  access_type: z.string().optional(),
  client_id: z.string().optional(),
  dcr_url: z.string().optional(),
  discovery_url: z.string().optional(),
  default_redirect_url: z.string().optional(),
  callback_domain: z.string().optional(),
});

export async function handleAppsList(adapter: ProviderAdapter, args: unknown) {
  const { provider_id: _pi } = AppsListSchema.parse(args);
  const apps = await adapter.listApps();
  return { apps };
}

export async function handleAppsGet(adapter: ProviderAdapter, args: unknown) {
  const { provider_id: _pid, app_id } = AppsGetSchema.parse(args);
  const app = await adapter.getApp(app_id);
  return { app };
}

export async function handleAppsCreate(adapter: ProviderAdapter, args: unknown) {
  const input = AppsCreateSchema.parse(args);
  const app = await adapter.createApp({
    name: input.name,
    description: input.description,
    authorizationUrl: input.authorization_url,
    tokenUrl: input.token_url,
    scopes: input.scopes,
    usePkce: input.use_pkce,
    accessType: input.access_type,
    clientId: input.client_id,
    dcrUrl: input.dcr_url,
    discoveryUrl: input.discovery_url,
    defaultRedirectUrl: input.default_redirect_url,
    callbackDomain: input.callback_domain,
  });
  return { app };
}
