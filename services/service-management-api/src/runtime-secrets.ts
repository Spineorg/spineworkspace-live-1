import { apiSecrets, providers, resolveSecretRefs, universalAuthToken, type InfisicalAccess, type SecretStoreBinding } from "@spineworkspace/service-management";
import type { Env } from "./env";

/**
 * How this Worker reaches Infisical. A Universal Auth identity (client ID and secret) is preferred: one token
 * source per isolate logs in and renews the access token itself. Otherwise a static INFISICAL_TOKEN is used.
 */
export function createInfisicalAccess(fetchImpl: typeof fetch) {
  let source: { clientId: unknown; clientSecret: unknown; token: SecretStoreBinding } | null = null;
  return function infisicalAccess(env: Env): InfisicalAccess {
    const base = { projectId: env.INFISICAL_PROJECT_ID, environment: env.INFISICAL_ENVIRONMENT || "prod", siteUrl: env.INFISICAL_SITE_URL };
    if (env.INFISICAL_CLIENT_ID && env.INFISICAL_CLIENT_SECRET) {
      if (!source || source.clientId !== env.INFISICAL_CLIENT_ID || source.clientSecret !== env.INFISICAL_CLIENT_SECRET) {
        source = { clientId: env.INFISICAL_CLIENT_ID, clientSecret: env.INFISICAL_CLIENT_SECRET, token: universalAuthToken({ clientId: env.INFISICAL_CLIENT_ID, clientSecret: env.INFISICAL_CLIENT_SECRET, siteUrl: env.INFISICAL_SITE_URL }, fetchImpl) };
      }
      return { ...base, token: source.token };
    }
    return { ...base, token: env.INFISICAL_TOKEN };
  };
}

const declared = new Set(apiSecrets.map((secret) => secret.name));
const FAILURE_CACHE_MS = 15_000;

/**
 * Resolves the API's declared secrets from Infisical, reusing the result within an isolate, and keeps the
 * models.dev provider keys in process.env in step with Infisical (models.dev reads them there). A key is removed
 * only when Infisical says it no longer exists; one that could not be read keeps its last value, and the next
 * read is retried after a short wait instead of the full cache period. Values never leave this module except as
 * request credentials.
 */
export function createRuntimeSecrets(fetchImpl: typeof fetch, cacheMs: number, infisicalAccess: (env: Env) => InfisicalAccess) {
  let cached: { at: number; ttl: number; key: string; values: Record<string, string> } | null = null;
  return async function runtimeSecrets(env: Env): Promise<Record<string, string>> {
    const access = infisicalAccess(env);
    const key = `${access.projectId ?? ""}/${access.environment}`;
    if (cached && cached.key === key && Date.now() - cached.at < cached.ttl) return cached.values;
    const resolution = await resolveSecretRefs(access, [...declared], declared, fetchImpl);
    const values: Record<string, string> = { ...resolution.values };
    for (const name of resolution.unreadable) {
      const previous = cached?.key === key ? cached.values[name] : undefined;
      if (previous) values[name] = previous;
    }
    if (access.token && access.projectId) {
      for (const provider of providers) {
        const name = provider.credentialEnv;
        if (!name) continue;
        if (values[name]) process.env[name] = values[name];
        else if (resolution.missing.includes(name)) delete process.env[name];
      }
    }
    cached = { at: Date.now(), ttl: resolution.unreadable.length ? Math.min(cacheMs, FAILURE_CACHE_MS) : cacheMs, key, values };
    return values;
  };
}
