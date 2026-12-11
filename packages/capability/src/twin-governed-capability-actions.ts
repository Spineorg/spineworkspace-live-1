/**
 * Twin `action_key` values that map to semantic capabilities on the Govern → Hermes chain.
 */

import {
  GOVERNED_SALESFORCE_CAPABILITY_ID,
  type GovernedDispatchBindings,
  canDispatchViaGovernedChain,
} from "./governed-service-dispatch";

export interface TwinGovernedCapabilityMapping {
  capabilityId: string;
  semanticCapabilityId: string;
}

export const TWIN_GOVERNED_CAPABILITY_BY_ACTION_KEY: Record<string, TwinGovernedCapabilityMapping> =
  {
    [GOVERNED_SALESFORCE_CAPABILITY_ID]: {
      capabilityId: GOVERNED_SALESFORCE_CAPABILITY_ID,
      semanticCapabilityId: "crm.account.update",
    },
    salesforce_account_update: {
      capabilityId: GOVERNED_SALESFORCE_CAPABILITY_ID,
      semanticCapabilityId: "crm.account.update",
    },
  };

export function resolveTwinGovernedCapability(
  actionKey: string
): TwinGovernedCapabilityMapping | null {
  return TWIN_GOVERNED_CAPABILITY_BY_ACTION_KEY[actionKey] ?? null;
}

export function twinCanUseGovernedChain(
  env: GovernedDispatchBindings,
  actionKey: string,
  serviceSecret: string
): boolean {
  const mapping = resolveTwinGovernedCapability(actionKey);
  if (!mapping) return false;
  return canDispatchViaGovernedChain(env, mapping.capabilityId, serviceSecret);
}

/** Salesforce Id or explicit accountId in Twin act parameters. */
export function resolveSalesforceAccountRef(
  entityId: string | undefined,
  parameters: Record<string, unknown>
): string | null {
  const fromParams = parameters.accountId ?? parameters.salesforce_account_id;
  if (typeof fromParams === "string" && fromParams.trim()) return fromParams.trim();
  if (typeof entityId === "string" && /^001[A-Za-z0-9]{6,15}$/.test(entityId.trim())) {
    return entityId.trim();
  }
  return null;
}

export function extractSalesforceUpdateFields(
  parameters: Record<string, unknown>
): Record<string, unknown> {
  const fields = parameters.fields;
  if (fields && typeof fields === "object" && !Array.isArray(fields)) {
    return { ...(fields as Record<string, unknown>) };
  }
  const { accountId: _a, salesforce_account_id: _s, entity_type: _e, entity_id: _i, ...rest } =
    parameters;
  return rest;
}
