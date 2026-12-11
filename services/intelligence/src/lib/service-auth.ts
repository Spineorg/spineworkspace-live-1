/**
 * Service-to-service authorization for internal routes.
 *
 * Fails closed. An unset environment is not development, and an unset secret is
 * not a reason to skip the check — both previously granted access, which left
 * the governance surface and the model-spending agent routes open whenever a
 * binding was missing.
 */
export interface ServiceAuthInput {
  environment?: string;
  configuredSecret?: string;
  presentedSecret?: string | null;
}

export function isServiceAuthorized({
  environment,
  configuredSecret,
  presentedSecret,
}: ServiceAuthInput): boolean {
  if (environment === "development" || environment === "test") return true;
  if (!configuredSecret) return false;
  return presentedSecret === configuredSecret;
}
