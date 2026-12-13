import { z } from "zod";
import type { ActivationConnectionSource } from "./activation-run";

const connection = z.object({
  connectionId: z.string().regex(/^[a-z0-9_-]{1,256}$/i),
  tenantId: z.string(),
  workspaceId: z.string(),
  displayName: z.string(),
  provider: z.string().optional(),
  authority: z.object({
    kind: z.string().nullable(),
    evidenceRef: z.string().optional(),
    confirmedAt: z.string().nullable(),
  }).optional(),
  owner: z.object({ kind: z.string() }),
  health: z.string(),
  authorizationStatus: z.string(),
  revokedAt: z.string().optional(),
  facts: z.object({
    connected: z.object({ state: z.string() }),
    executable: z.object({ state: z.string() }),
  }),
  grants: z.array(z.object({
    tenantId: z.string(),
    connectionId: z.string(),
    grantId: z.string(),
    status: z.string(),
    scopes: z.array(z.string()),
    expiresAt: z.string().optional(),
    revokedAt: z.string().optional(),
  })),
  capabilityRoutes: z.array(z.object({
    connectionId: z.string(),
    capabilityId: z.string(),
    enabled: z.boolean(),
  })),
});

type Scope = { tenantId: string; workspaceId: string; actorId: string };

function eligibleSource(value: unknown, scope: Scope, now: number): ActivationConnectionSource | null {
  const parsed = connection.safeParse(value);
  if (!parsed.success) return null;
  const item = parsed.data;
  if (
    item.tenantId !== scope.tenantId || item.workspaceId !== scope.workspaceId ||
    item.owner.kind !== "tenant" || item.health !== "healthy" ||
    item.authorizationStatus !== "active" || item.revokedAt || item.facts.connected.state !== "yes"
  ) return null;

  const grants = item.grants.filter((grant) =>
    grant.tenantId === scope.tenantId && grant.connectionId === item.connectionId &&
    grant.status === "active" && !grant.revokedAt &&
    (grant.expiresAt === undefined || Date.parse(grant.expiresAt) > now));
  const grantedScopes = [...new Set(grants.flatMap((grant) => grant.scopes).filter(Boolean))].sort();
  if (grantedScopes.length === 0) return null;

  // Only the connection owner may attest which Loader binding backs this
  // Marketplace connection. An identical provider name cannot establish it.
  const bindingId = `nango:hubspot:${scope.tenantId}`;
  const authority = item.authority;
  const hydrationBinding = item.provider === "hubspot" &&
    grantedScopes.includes("crm.objects.companies.read") &&
    authority?.kind === "integration-manager" &&
    authority.evidenceRef === bindingId && authority.confirmedAt &&
    Date.parse(authority.confirmedAt) <= now
      ? { id: bindingId, confirmedAt: authority.confirmedAt }
      : undefined;

  return {
    id: item.connectionId,
    name: item.displayName,
    kind: "connector",
    via: "marketplace-installation",
    authorization: "authorized",
    health: item.health,
    grantedScopes,
    grantIds: grants.map((grant) => grant.grantId).sort(),
    ...(hydrationBinding ? { hydrationBinding } : {}),
    capabilityIds: item.facts.executable.state === "yes"
      ? [...new Set(item.capabilityRoutes
        .filter((route) => route.enabled && route.connectionId === item.connectionId)
        .map((route) => route.capabilityId))].sort()
      : [],
  };
}

async function readOwner(fetcher: Fetcher | undefined, scope: Scope, id?: string): Promise<unknown> {
  if (!fetcher) throw new Error("activation_sources_unavailable");
  const response = await fetcher.fetch(new Request(
    `https://marketplace-installation/api/v1/marketplace/connections${id ? "/" + encodeURIComponent(id) : ""}`,
    {
      headers: {
        "x-tenant-id": scope.tenantId, "x-workspace-id": scope.workspaceId, "x-user-id": scope.actorId,
        "cf-worker": "gateway",
      },
    },
  ));
  if (response.status === 404 && id) return null;
  if (!response.ok) throw new Error("activation_sources_unavailable");
  const body = z.object({ data: z.unknown() }).parse(await response.json());
  if (body.data === undefined) throw new Error("activation_sources_unavailable");
  return body.data;
}

export function activationConnectionPorts(fetcher: Fetcher | undefined) {
  return {
    async listConnectionSources(tenantId: string, workspaceId: string, actorId: string) {
      const scope = { tenantId, workspaceId, actorId };
      const values = z.array(z.unknown()).parse(await readOwner(fetcher, scope));
      const now = Date.now();
      return values.flatMap((value) => {
        const item = eligibleSource(value, scope, now);
        return item ? [item] : [];
      });
    },
    async readConnectionSource(tenantId: string, workspaceId: string, actorId: string, id: string) {
      const scope = { tenantId, workspaceId, actorId };
      const item = eligibleSource(await readOwner(fetcher, scope, id), scope, Date.now());
      return item?.id === id ? item : null;
    },
  };
}
