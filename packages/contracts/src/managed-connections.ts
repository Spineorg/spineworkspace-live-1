/** Provider definitions for the personal connection intent store. */
export const MANAGED_CONNECTION_PROVIDERS = {
  notion: { configurationVersion: "notion-mcp-v1" },
  hubspot: { configurationVersion: "hubspot-nango-personal-v1" },
} as const;

export type ManagedConnectionProviderKey = keyof typeof MANAGED_CONNECTION_PROVIDERS | `nango:${string}`;
export type ManagedConnectionEnvironment = "production" | "preview" | "development";

export interface ManagedConnectionIntent {
  readonly id: string;
  readonly tenantId: string;
  readonly workspaceId: string;
  readonly ownerActorId: string;
  readonly providerKey: ManagedConnectionProviderKey;
  readonly configurationVersion: string;
  /** An intent namespace, not an attestation of the caller's deployment. */
  readonly environment: ManagedConnectionEnvironment;
  readonly enabled: boolean;
  readonly version: number;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface CreateManagedConnectionIntent {
  readonly providerKey: ManagedConnectionProviderKey;
  readonly environment: ManagedConnectionEnvironment;
}

export interface ManagedConnectionIntentResponse {
  readonly intent: ManagedConnectionIntent;
}

export interface ManagedConnectionIntentListResponse {
  readonly intents: readonly ManagedConnectionIntent[];
}

export interface ManagedConnectionFlowResponse {
  readonly flow: {
    readonly id: string;
    readonly intentId: string;
    /** Returned only on creation. The store retains only its SHA-256 hash. */
    readonly nonce: string;
    readonly expiresAt: string;
    readonly intentVersion: number;
  };
}

export interface ConsumeManagedConnectionFlow {
  readonly nonce: string;
}

export interface ConsumedManagedConnectionFlowResponse {
  readonly intent: ManagedConnectionIntent;
  readonly flow: {
    readonly id: string;
    readonly intentId: string;
    readonly consumedAt: string;
  };
}

export const MANAGED_CONNECTION_INTENT_PATH = "/api/v1/managed-connection-intents";
export const MANAGED_CONNECTION_FLOW_TTL_MS = 10 * 60 * 1000;

export const PERSONAL_HUBSPOT_AUTHORIZATION_PATH =
  `${MANAGED_CONNECTION_INTENT_PATH}/hubspot/authorization`;

export type PersonalHubSpotAuthorizationState =
  | "not_connected"
  | "authorized"
  | "reauthorization_required"
  | "disabled"
  | "unavailable";

export interface PersonalHubSpotAuthorization {
  readonly state: PersonalHubSpotAuthorizationState;
}

export const PERSONAL_HUBSPOT_COMPANY_GRANTS_PATH =
  `${MANAGED_CONNECTION_INTENT_PATH}/hubspot/company-grants`;
