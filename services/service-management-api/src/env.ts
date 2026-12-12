import type { SecretStoreBinding } from "@spineworkspace/service-management";

/** Bindings and variables of the Service Management API Worker. No secret value is a plain variable here. */
export type Env = {
  ENVIRONMENT: string;
  /** Comma-separated origins of the Service Management UI. */
  UI_ORIGINS: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_ZONE_ID?: string;
  CLOUDFLARE_API_BASE_URL?: string;
  /** "1" lets governed Cloudflare actions run. Off unless set. */
  CLOUDFLARE_CONTROL_ENABLED?: string;
  INFISICAL_PROJECT_ID?: string;
  INFISICAL_ENVIRONMENT?: string;
  INFISICAL_SITE_URL?: string;
  /** From the Cloudflare Secrets Store; a plain string in local development. */
  INFISICAL_TOKEN?: SecretStoreBinding | string;
  /** Spine Fabric SQL plane (Neon) through Hyperdrive. */
  HYPERDRIVE?: { connectionString: string };
  /** Operator-configured probe targets: SERVICE_MANAGEMENT_<SERVICE_ID>_URL. */
  [key: `SERVICE_MANAGEMENT_${string}_URL`]: string | undefined;
};
