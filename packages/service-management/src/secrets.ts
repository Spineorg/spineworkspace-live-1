// The secrets the Service Management API needs, by name, and their state in Infisical. Values are read only
// where they are used (resolveSecretRefs in the Worker); this view never carries one.
import { checkSecretRefs, type InfisicalAccess, type SecretRefCheck, type SecretRefState } from "../../secrets/src/index";
import { providers } from "../../models.dev/src/catalog";

export type ApiSecret = { name: string; purpose: string; usedBy: "cloudflare" | "models" };

export const apiSecrets: ApiSecret[] = [
  { name: "CLOUDFLARE_API_TOKEN", purpose: "Reads the Cloudflare inventory, and runs governed Cloudflare actions once changes are allowed.", usedBy: "cloudflare" },
  ...providers.flatMap((provider): ApiSecret[] => provider.credentialEnv
    ? [{ name: provider.credentialEnv, purpose: `${provider.name} key for model delegation. The route also needs ${provider.endpointEnv ?? "an endpoint"}.`, usedBy: "models" }]
    : []),
];

export type SecretsView = {
  schemaVersion: "service-management.secrets.v1";
  source: "infisical";
  connection: SecretRefCheck["connection"];
  environment: string;
  projectConfigured: boolean;
  refs: (ApiSecret & { state: SecretRefState })[];
  checkedAt: string | null;
  note: string;
};

export async function getSecretStatus(access: InfisicalAccess, fetchImpl: typeof fetch = fetch): Promise<SecretsView> {
  const check = await checkSecretRefs(access, apiSecrets.map((secret) => secret.name), fetchImpl);
  const states = new Map(check.refs.map((ref) => [ref.name, ref.state]));
  return {
    schemaVersion: "service-management.secrets.v1",
    source: "infisical",
    connection: check.connection,
    environment: check.environment,
    projectConfigured: Boolean(access.projectId),
    refs: apiSecrets.map((secret) => ({ ...secret, state: states.get(secret.name) ?? "not_checked" })),
    checkedAt: check.checkedAt,
    note: check.connection === "not_configured"
      ? "No Infisical token or project is bound to the API, so no secret was checked."
      : "Each secret was read by name with its value hidden. Present means it exists in Infisical, not that the service it unlocks works.",
  };
}

export { checkSecretRefs, resolveSecretRefs, type InfisicalAccess, type SecretStoreBinding, type SecretRefState } from "../../secrets/src/index";
export { providers } from "../../models.dev/src/catalog";
