/**
 * Intelligence service composition — wires Cloudflare bindings to ModelGateway port.
 *
 * This is the single composition point for the runtime model path, so it builds
 * the route inventory itself. A gateway created here without admitted routes
 * would throw on every call, which is why the inventory is not optional.
 */

import type {
  ModelGateway,
  ModelRoute,
  ModelRoutingAuthority,
} from "@spineworkspace/contracts/infrastructure";
import {
  createCloudflareModelGateway,
  type AiSearchBinding,
  type CloudflareAiBinding,
} from "@spineworkspace/cloudflare-adapters";
import { buildIntelligenceModelInventory } from "../../lib/model-inventory";

export interface IntelligenceModelEnv {
  AI?: CloudflareAiBinding;
  OPENROUTER_API_KEY?: string;
  OPENAI_API_KEY?: string;
  XAI_API_KEY?: string;
  GOOGLE_API_KEY?: string;
  ANTHROPIC_API_KEY?: string;
  AI_GATEWAY_ID?: string;
  AI_GATEWAY_ACCOUNT_ID?: string;
  AI_SEARCH?: AiSearchBinding;
  [key: string]: unknown;
}

export interface ModelGatewayCompositionOptions {
  tenantId: string;
  principalId: string;
  workspaceId?: string;
  intent?: string;
  availableRoutes?: ModelRoute[];
  authority?: ModelRoutingAuthority;
  workersAiBindingId?: string;
  resolveCredential?: Parameters<typeof createCloudflareModelGateway>[0]["resolveCredential"];
}

export async function createModelGatewayFromEnv(
  env: IntelligenceModelEnv,
  options: ModelGatewayCompositionOptions
): Promise<ModelGateway> {
  const inventory = options.availableRoutes
    ? undefined
    : await buildIntelligenceModelInventory({
        env,
        tenantId: options.tenantId,
        principalId: options.principalId,
        workspaceId: options.workspaceId,
      });

  const authority: ModelRoutingAuthority = options.authority ?? {
    tenantId: options.tenantId,
    principalId: options.principalId,
    ...(options.workspaceId ? { workspaceId: options.workspaceId } : {}),
  };

  return createCloudflareModelGateway({
    ai: env.AI,
    workersAiBindingId: options.workersAiBindingId,
    aiSearch: env.AI_SEARCH,
    env,
    availableRoutes: options.availableRoutes ?? inventory?.routes,
    authority,
    intent: options.intent,
    resolveCredential: options.resolveCredential ?? inventory?.resolveCredential,
  });
}
