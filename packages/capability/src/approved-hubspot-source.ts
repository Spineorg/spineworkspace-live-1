import type { PersonalHubSpotScope } from "./personal-hubspot-grant";

/** Server configuration only. Browser input never selects a broker connection. */
export interface ApprovedHubSpotSource {
  reference: string;
  revision: string;
  label: string;
  tenantId: string;
  workspaceId: string;
  actorId?: string;
  integrationId: string;
  connectionId: string;
  portalId: string;
}

export function approvedHubSpotSources(raw: string | undefined): ApprovedHubSpotSource[] {
  if (!raw?.trim()) return [];
  const data: unknown = JSON.parse(raw);
  if (!Array.isArray(data) || data.length > 50) throw new Error("hubspot_source_configuration_invalid");
  const references = new Set<string>();
  return data.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new Error("hubspot_source_configuration_invalid");
    const value = item as Record<string, unknown>;
    const fields = ["reference", "revision", "label", "tenantId", "workspaceId", "integrationId", "connectionId", "portalId"];
    if (Object.keys(value).some(key => !fields.includes(key) && key !== "actorId") ||
        fields.some(key => typeof value[key] !== "string" || !(value[key] as string).trim() || (value[key] as string).length > 200) ||
        (value.actorId !== undefined && (typeof value.actorId !== "string" || !value.actorId || value.actorId.length > 200)) ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(value.reference as string) ||
        !/^[a-zA-Z0-9_.-]{1,100}$/.test(value.revision as string) ||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(value.integrationId as string) ||
        !/^[1-9][0-9]{0,19}$/.test(value.portalId as string) ||
        references.has(value.reference as string)) throw new Error("hubspot_source_configuration_invalid");
    references.add(value.reference as string);
    return value as unknown as ApprovedHubSpotSource;
  });
}

export function hubSpotSourceAllows(source: ApprovedHubSpotSource, scope: PersonalHubSpotScope): boolean {
  return source.tenantId === scope.tenantId && source.workspaceId === scope.workspaceId &&
    (source.actorId === undefined || source.actorId === scope.actorId);
}
