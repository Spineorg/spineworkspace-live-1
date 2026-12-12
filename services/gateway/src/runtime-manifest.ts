import inventory from "./operations/service-inventory.generated.json";

/**
 * `GET /api/v1/operations/runtime-manifest` — the availability ladder every frontend reads.
 *
 * The manifest is derived, never authoritative: it lists what the repository declares, records each service's
 * MCP registry state where one exists, and names the observations it does **not** have. A caller can therefore
 * render "declared" honestly and cannot mistake it for "deployed", "healthy" or "executable".
 *
 * The ladder is fixed: declared → discovered → deployed → bound → authenticated → executable → verified. This
 * contract only ever reports the first two; later rungs need provider observations that do not exist yet.
 */

export const RUNTIME_MANIFEST_CONTRACT = "platform-runtime-manifest.v1";

/** Rungs, in order. A manifest entry names the highest rung it can evidence. */
export const AVAILABILITY_LADDER = [
  "declared",
  "discovered",
  "deployed",
  "bound",
  "authenticated",
  "executable",
  "verified",
] as const;

export type AvailabilityRung = (typeof AVAILABILITY_LADDER)[number];

export interface RuntimeManifestScope {
  tenantId: string;
  workspaceId: string;
  actorId: string;
  membershipRole: string;
  productSessionVerified: boolean;
}

export interface RuntimeManifestEntry {
  /** Repository identity: the service directory. */
  id: string;
  worker: string;
  source: string;
  runtime: string;
  environments: string[];
  /** Highest rung this contract can evidence for the resource. Never above "discovered". */
  availability: AvailabilityRung;
  /** The MCP registry state the repository declares, when the Worker is a registered MCP server. */
  mcpRegistryState: string | null;
  /** What would be needed to move this entry up the ladder. */
  nextEvidence: string;
}

export interface RuntimeManifest {
  contract: typeof RUNTIME_MANIFEST_CONTRACT;
  scope: { tenantId: string; workspaceId: string };
  generatedFrom: string;
  availabilityLadder: readonly AvailabilityRung[];
  services: RuntimeManifestEntry[];
  counts: Record<string, number>;
  /** Observations this contract does not make. Named so no caller assumes them. */
  notObserved: string[];
}

const ADMIN_ROLES = new Set(["owner", "admin"]);
const reply = (value: unknown, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "private, no-store" } });

/** Pure builder, so tests can assert the ladder without a request. */
export function buildRuntimeManifest(scope: Pick<RuntimeManifestScope, "tenantId" | "workspaceId">): RuntimeManifest {
  const services: RuntimeManifestEntry[] = inventory.services.map((service) => ({
    id: service.id,
    worker: service.worker,
    source: service.source,
    runtime: service.runtime,
    environments: service.environments,
    // A wrangler config proves the resource is declared. Whether that Worker exists is a provider observation
    // this contract does not make, so it stays at "declared" until a deployment read exists.
    availability: "declared",
    mcpRegistryState: service.mcpRegistryState,
    nextEvidence: "provider deployment read (Worker, version, percentage)",
  }));

  const counts: Record<string, number> = {};
  for (const rung of AVAILABILITY_LADDER) counts[rung] = services.filter((s) => s.availability === rung).length;

  return {
    contract: RUNTIME_MANIFEST_CONTRACT,
    scope: { tenantId: scope.tenantId, workspaceId: scope.workspaceId },
    generatedFrom: inventory.source,
    availabilityLadder: AVAILABILITY_LADDER,
    services,
    counts,
    notObserved: ["deployment", "health", "version", "bindings", "authentication", "execution"],
  };
}

export async function handleRuntimeManifestGateway(request: Request, scope: RuntimeManifestScope): Promise<Response> {
  if (!scope.productSessionVerified || !scope.tenantId || !scope.workspaceId || !scope.actorId)
    return reply({ error: "product_session_required" }, 401);
  if (!ADMIN_ROLES.has(scope.membershipRole.toLowerCase())) return reply({ error: "forbidden" }, 403);
  if (request.headers.get("x-expected-workspace-id") !== scope.workspaceId)
    return reply({ error: "workspace_scope_changed" }, 409);

  const url = new URL(request.url);
  if (url.pathname !== "/api/v1/operations/runtime-manifest" || url.search) return reply({ error: "route_not_found" }, 404);
  if (request.method !== "GET") return reply({ error: "method_not_allowed" }, 405);

  return reply(buildRuntimeManifest(scope));
}
