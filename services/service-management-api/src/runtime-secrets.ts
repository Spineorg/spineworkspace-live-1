import { apiSecrets, providers, resolveSecretRefs, type InfisicalAccess } from "@spineworkspace/service-management";
import type { Env } from "./env";

export function infisicalAccess(env: Env): InfisicalAccess {
  return {
    token: env.INFISICAL_TOKEN,
    projectId: env.INFISICAL_PROJECT_ID,
    environment: env.INFISICAL_ENVIRONMENT || "prod",
    siteUrl: env.INFISICAL_SITE_URL,
  };
}

const declared = new Set(apiSecrets.map((secret) => secret.name));

/**
 * Resolves the API's declared secrets from Infisical, at most once per cache period per isolate, and keeps the
 * models.dev provider keys in process.env in step with Infisical (models.dev reads them there). Values never
 * leave this module except as request credentials.
 */
export function createRuntimeSecrets(fetchImpl: typeof fetch, cacheMs: number) {
  let cached: { at: number; key: string; values: Record<string, string> } | null = null;
  return async function runtimeSecrets(env: Env): Promise<Record<string, string>> {
    const access = infisicalAccess(env);
    const key = `${access.projectId ?? ""}/${access.environment}`;
    if (cached && cached.key === key && Date.now() - cached.at < cacheMs) return cached.values;
    const resolution = await resolveSecretRefs(access, [...declared], declared, fetchImpl);
    const configured = Boolean(access.token && access.projectId);
    if (configured) {
      for (const provider of providers) {
        if (!provider.credentialEnv) continue;
        const value = resolution.values[provider.credentialEnv];
        if (value) process.env[provider.credentialEnv] = value;
        else delete process.env[provider.credentialEnv];
      }
    }
    cached = { at: Date.now(), key, values: resolution.values };
    return resolution.values;
  };
}
