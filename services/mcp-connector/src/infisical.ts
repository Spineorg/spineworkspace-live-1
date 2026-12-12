/**
 * Infisical secret-ref fetcher — resolves declared `requiredSecretRefs`
 * (config/hosts/host-adapters.json) into live values for the host runtime.
 *
 * Canon constraints honored:
 *  - Values never cross the public tool surface — this module backs the
 *    INTERNAL elevated tool only; the returned values stay inside the host
 *    execution envelope (provider-native credentials materialize only at the
 *    point of execution).
 *  - Only refs declared in host-adapters.json `requiredSecretRefs` resolve —
 *    arbitrary vault paths/names are refused before any vault call.
 *  - Auth uses the machine service token (INFISICAL_TOKEN), bound from the
 *    Cloudflare Secrets Store — never a literal in the repo.
 *
 * API: Infisical v3 raw secrets (service-token Bearer — no login round-trip).
 */

export interface InfisicalEnv {
  INFISICAL_TOKEN?: { get(): Promise<string> } | string;
  INFISICAL_PROJECT_ID?: string;
  INFISICAL_ENV?: string;
  INFISICAL_SITE_URL?: string;
  INFISICAL_SECRET_PATH?: string;
}

export interface SecretRefResolution {
  secrets: Record<string, string>;
  resolved: string[];
  missing: string[];
  refused: string[];
}

async function infisicalToken(env: InfisicalEnv): Promise<string | null> {
  const t = env.INFISICAL_TOKEN;
  if (!t) return null;
  return typeof t === "string" ? t : t.get();
}

/** Declared secret refs = union of every adapter's requiredSecretRefs. */
export function declaredSecretRefs(adaptersJson: { adapters?: { requiredSecretRefs?: string[] }[] }): Set<string> {
  const refs = new Set<string>();
  for (const adapter of adaptersJson.adapters ?? []) {
    for (const ref of adapter.requiredSecretRefs ?? []) refs.add(ref);
  }
  return refs;
}

/**
 * Host-boundary: resolve the adapter declared for a host identity, and the
 * refs that adapter is allowed to fetch. A caller bound to adapter A may
 * never resolve adapter B's declared refs.
 */
export function adapterSecretRefs(
  adaptersJson: { adapters?: { id?: string; requiredSecretRefs?: string[] }[] },
  adapterId: string
): Set<string> {
  const adapter = (adaptersJson.adapters ?? []).find((a) => a.id === adapterId);
  return new Set(adapter?.requiredSecretRefs ?? []);
}

export function isKnownAdapter(
  adaptersJson: { adapters?: { id?: string }[] },
  adapterId: string
): boolean {
  return (adaptersJson.adapters ?? []).some((a) => a.id === adapterId);
}

export async function resolveSecretRefs(
  env: InfisicalEnv,
  refs: string[],
  declared: Set<string>
): Promise<SecretRefResolution> {
  const refused = refs.filter((r) => !declared.has(r));
  const wanted = refs.filter((r) => declared.has(r));
  const result: SecretRefResolution = { secrets: {}, resolved: [], missing: [], refused };
  if (!wanted.length) return result;

  const token = await infisicalToken(env);
  const projectId = env.INFISICAL_PROJECT_ID;
  if (!token || !projectId) {
    result.missing = wanted;
    return result;
  }

  const site = (env.INFISICAL_SITE_URL || "https://app.infisical.com").replace(/\/$/, "");
  const environment = env.INFISICAL_ENV || "prod";
  const secretPath = encodeURIComponent(env.INFISICAL_SECRET_PATH || "/");

  for (const ref of wanted) {
    try {
      const res = await fetch(
        `${site}/api/v3/secrets/raw/${encodeURIComponent(ref)}?workspaceId=${encodeURIComponent(projectId)}&environment=${encodeURIComponent(environment)}&secretPath=${secretPath}`,
        { headers: { Authorization: `Bearer ${token}` } }
      );
      if (!res.ok) {
        result.missing.push(ref);
        continue;
      }
      const body = (await res.json()) as { secret?: { secretKey?: string; secretValue?: string } };
      if (typeof body.secret?.secretValue === "string") {
        result.secrets[ref] = body.secret.secretValue;
        result.resolved.push(ref);
      } else {
        result.missing.push(ref);
      }
    } catch {
      result.missing.push(ref);
    }
  }
  return result;
}
