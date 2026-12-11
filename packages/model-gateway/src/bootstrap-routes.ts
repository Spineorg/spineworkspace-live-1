import type { ModelRoute } from "@spineworkspace/contracts/infrastructure";

export const DEFAULT_ONBOARDING_TURNS_ALLOWANCE = 50;

export interface BootstrapRouteOptions {
  tenantId: string;
  currentUsageCount?: number;
  maxAllowance?: number;
  openRouterBaseUrl?: string;
  cloudflareAccountId?: string;
  dataClassification?: "public" | "internal" | "confidential" | "restricted" | "personal";
}

/** @deprecated Onboarding does not grant model authority. Supply admitted inventory instead. */
export function getGovernedBootstrapRoutes(_options: BootstrapRouteOptions): ModelRoute[] {
  return [];
}
