import type { SecretStoreBinding } from "@spineworkspace/service-management";

/** Bindings and variables of the Service Management API Worker. No secret value is a plain variable here. */
export type Env = {
  ENVIRONMENT: string;
  /** Comma-separated origins of the Service Management UI. */
  UI_ORIGINS: string;
  ONE_AUTH_JWKS_URL?: string;
  ONE_AUTH_ISSUER?: string;
  ONE_AUTH_AUDIENCE?: string;
  /** Only this workspace can use operator resources. Workspace history has its own tenant scope. */
  OPERATOR_TENANT_ID?: string;
  OPERATOR_WORKSPACE_ID?: string;
  CLOUDFLARE_ACCOUNT_ID?: string;
  CLOUDFLARE_ZONE_ID?: string;
  CLOUDFLARE_API_BASE_URL?: string;
  /** "1" lets governed Cloudflare actions run. Off unless set. */
  CLOUDFLARE_CONTROL_ENABLED?: string;
  INFISICAL_PROJECT_ID?: string;
  INFISICAL_ENVIRONMENT?: string;
  INFISICAL_SITE_URL?: string;
  /** Universal Auth machine identity: preferred, because the Worker renews its own access tokens. */
  INFISICAL_CLIENT_ID?: SecretStoreBinding | string;
  INFISICAL_CLIENT_SECRET?: SecretStoreBinding | string;
  /** A static access token, used only when no Universal Auth identity is bound. Access tokens expire. */
  INFISICAL_TOKEN?: SecretStoreBinding | string;
  /** Spine Fabric SQL plane (Neon) through Hyperdrive. */
  HYPERDRIVE?: { connectionString: string };
  /** Operator-configured probe targets: SERVICE_MANAGEMENT_<SERVICE_ID>_URL. */
  [key: `SERVICE_MANAGEMENT_${string}_URL`]: string | undefined;
};
