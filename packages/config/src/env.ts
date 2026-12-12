import { z } from "zod";

// ─── single source of truth for every server env var ─────────────────────────
// No service may read process.env directly. All env access goes through this file.

// ─── platform infra (agnostic — provider name never appears in app code) ─────
export const serverEnvSchema = z.object({
  // Fortress database — provider-agnostic binding name
  FORTRESS_DATABASE_URL: z.string().url(),
  FORTRESS_DATABASE_AUTH_TOKEN: z.string().min(1),

  // Cloudflare D1 — operational cache
  SPINE_CACHE_DB: z.string().min(1),

  // Auth — mandatory, non-removable
  AUTH_PROVIDER: z.enum(["descope", "clerk"]).default("descope"),
  AUTH_PROVIDER_CLIENT_ID: z.string().min(1),
  AUTH_PROVIDER_CLIENT_SECRET: z.string().min(1),
  AUTH_JWT_ISSUER: z.string().url().optional(),
  AUTH_JWT_AUDIENCE: z.string().min(1).optional(),
  OAUTH_PRIVATE_KEY: z.string().min(1).optional(),

  // CORS — never hardcoded origins
  ALLOWED_ORIGINS: z.string().min(1),

  // Platform API base — single canonical URL for all frontend↔backend calls
  PLATFORM_API_BASE_URL: z.string().url(),

  // Tenant/org defaults
  DEFAULT_TENANT_ID: z.string().uuid().optional(),
  CUSTOMER_ZERO_TENANT_ID: z.string().uuid().optional(),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

export function validateServerEnv(raw: Record<string, string | undefined>): ServerEnv {
  const parsed = serverEnvSchema.safeParse(raw);
  if (!parsed.success) {
    const missing = parsed.error.issues
      .filter((i) => i.code === "invalid_type" || i.code === "too_small")
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Invalid server environment:\n${missing}`);
  }
  cachedEnv = parsed.data;
  return parsed.data;
}

export function getEnv<K extends keyof ServerEnv>(key: K): ServerEnv[K] {
  if (!cachedEnv) {
    throw new Error(
      "Server environment not validated. Call validateServerEnv(process.env) at service entrypoint before accessing env."
    );
  }
  return cachedEnv[key];
}

// Provider-agnostic secrets resolver — never exposes provider names to app code
export type SecretRef = {
  bindingName: string;
  fallbackEnvKey?: string;
};

export const REQUIRED_SECRETS: SecretRef[] = [
  // Fortress database
  { bindingName: "FORTRESS_DATABASE_URL" },
  // Auth provider credentials
  { bindingName: "AUTH_PROVIDER_CLIENT_SECRET" },
  { bindingName: "OAUTH_PRIVATE_KEY" },
  // Connector OAuth credentials
  { bindingName: "HUBSPOT_CLIENT_SECRET" },
  { bindingName: "SALESFORCE_CLIENT_SECRET" },
  { bindingName: "SLACK_CLIENT_SECRET" },
  { bindingName: "NOTION_CLIENT_SECRET" },
  { bindingName: "ASANA_CLIENT_SECRET" },
  { bindingName: "LINEAR_CLIENT_SECRET" },
  { bindingName: "JIRA_CLIENT_SECRET" },
  { bindingName: "GOOGLE_CLIENT_SECRET" },
  { bindingName: "GITHUB_CLIENT_SECRET" },
  { bindingName: "STRIPE_CLIENT_SECRET" },
  { bindingName: "ZENDESK_CLIENT_SECRET" },
  { bindingName: "INTERCOM_CLIENT_SECRET" },
  { bindingName: "ZOHO_CRM_CLIENT_SECRET" },
  // Webhook signing secrets
  { bindingName: "GITHUB_WEBHOOK_SECRET" },
  { bindingName: "HUBSPOT_WEBHOOK_SECRET" },
  { bindingName: "SALESFORCE_WEBHOOK_SECRET" },
  { bindingName: "STRIPE_WEBHOOK_SECRET" },
  { bindingName: "RAZORPAY_WEBHOOK_SECRET" },
  { bindingName: "SLACK_SIGNING_SECRET" },
  // Integration management
  { bindingName: "NANGO_SECRET_KEY" },
  { bindingName: "DESCOPE_MANAGEMENT_KEY" },
  { bindingName: "CLERK_SECRET_KEY" },
];

export function assertSecretsBound(env: Record<string, unknown>): void {
  const missing = REQUIRED_SECRETS.filter((s) => !env[s.bindingName]).map((s) => s.bindingName);
  if (missing.length > 0) {
    throw new Error(
      `Missing required secret bindings in wrangler.toml:\n${missing.join("\n")}\n\n` +
        "Add [[secrets]] / secret_name bindings for each missing entry."
    );
  }
}
