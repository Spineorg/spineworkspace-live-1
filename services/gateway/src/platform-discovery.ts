import {
  composeProjectionSnapshot,
  type ProjectionSnapshotResponse,
} from "@spineworkspace/projection-engine";

import type { Env } from "./index";
import { resolveConnectedEcosystemEvidence } from "./connected-ecosystem";

export type PlatformResponse<T> = {
  contractVersion: string;
  traceId: string;
  tenantId: string;
  workspaceId: string;
  generatedAt: string;
  freshness: string;
  state: "ready" | "partial" | "degraded" | "pending";
  data: T;
  errors?: Record<string, string>;
  provenance?: Record<string, unknown>;
};

export type NavigationItem = {
  id: string;
  label: string;
  icon?: string;
  route: string;
  projectionId?: string;
  visibility: "visible" | "hidden" | "disabled";
  access: "read" | "operate" | "admin";
  badge?: { value: number; severity?: "info" | "warning" | "critical" };
  reasonDisabled?: string;
};

export type NavigationSection = {
  id: string;
  label: string;
  items: NavigationItem[];
};

export type WorkspaceDiscoveryResponse = {
  navigation: NavigationSection[];
  projections: { id: string; route: string; state: string }[];
  connectors: { available: number; connected: number; degraded: number; syncRunning: number };
  connectedTools: {
    id: string;
    name: string;
    status: "active" | "connected";
    capabilityIds: string[];
  }[];
  capabilities: { id: string; title: string; access: string }[];
  approvals: { pending: number; urgent: number };
  /**
   * Legacy label kept for existing readers. `lastHydratedAt` is when knowledge
   * was hydrated, not when a source owner reported data, so it cannot establish
   * freshness. Read `projectionSnapshot` instead.
   */
  continuity: { freshness: string; lastHydratedAt?: string; contextAvailable: boolean };
  /** Per-domain coverage, owner-reported freshness, context_hash, expires_at, confidence. */
  projectionSnapshot: ProjectionSnapshotResponse;
  health: {
    gateway: "healthy" | "degraded" | "unavailable";
    spine: "healthy" | "degraded" | "unavailable";
    integrations: "healthy" | "degraded" | "unavailable";
  };
};

const DEFAULT_NAV: NavigationSection[] = [
  {
    id: "work",
    label: "Work",
    items: [
      { id: "home", label: "Home", route: "/", visibility: "visible", access: "read" },
      { id: "inbox", label: "Inbox", route: "/inbox", visibility: "visible", access: "read" },
      { id: "tasks", label: "Tasks", route: "/tasks", visibility: "visible", access: "operate" },
      {
        id: "approvals",
        label: "Approvals",
        route: "/approvals",
        visibility: "visible",
        access: "operate",
      },
      {
        id: "notifications",
        label: "Notifications",
        route: "/notifications",
        visibility: "visible",
        access: "read",
      },
    ],
  },
  {
    id: "communications",
    label: "Communications",
    items: [
      { id: "email", label: "Email", route: "/email", visibility: "visible", access: "operate" },
      {
        id: "calendar",
        label: "Calendar",
        route: "/calendar",
        visibility: "visible",
        access: "operate",
      },
      {
        id: "meetings",
        label: "Meetings",
        route: "/meetings",
        visibility: "visible",
        access: "read",
      },
      { id: "chat", label: "Chat", route: "/chat", visibility: "visible", access: "operate" },
      { id: "calls", label: "Calls", route: "/calls", visibility: "visible", access: "read" },
    ],
  },
  {
    id: "knowledge",
    label: "Knowledge",
    items: [
      {
        id: "documents-shared",
        label: "Documents Shared",
        route: "/documents",
        visibility: "visible",
        access: "read",
      },
      { id: "notes", label: "Notes", route: "/notes", visibility: "visible", access: "operate" },
      {
        id: "knowledge-base",
        label: "Knowledge Base",
        route: "/knowledge",
        visibility: "visible",
        access: "read",
      },
      {
        id: "brainstorming",
        label: "Brainstorming Sessions",
        route: "/brainstorming",
        visibility: "visible",
        access: "operate",
      },
    ],
  },
  {
    id: "platform",
    label: "Platform",
    items: [
      {
        id: "integration-manager",
        label: "Integration Manager",
        route: "/integrations",
        visibility: "visible",
        access: "admin",
      },
      {
        id: "capabilities",
        label: "Capability Manager",
        route: "/capabilities",
        visibility: "visible",
        access: "admin",
      },
      {
        id: "governance",
        label: "Governance",
        route: "/governance",
        visibility: "visible",
        access: "admin",
      },
      {
        id: "observability",
        label: "Observability",
        route: "/observability",
        visibility: "visible",
        access: "read",
      },
    ],
  },
];

function traceId(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function healthyStatus(available: boolean): "healthy" | "degraded" | "unavailable" {
  return available ? "healthy" : "unavailable";
}

/**
 * Navigation is projection, not authorisation — but an item the actor cannot
 * use must not be presented as usable. Where the actor's access level is not
 * established, items above `read` are disabled with a stated reason rather than
 * shown. Absence of evidence is not a grant (Authority Law).
 */
function projectNavigation(
  sections: NavigationSection[],
  actorAccess: NavigationItem["access"] | null
): NavigationSection[] {
  const rank: Record<NavigationItem["access"], number> = { read: 0, operate: 1, admin: 2 };
  const actorRank = actorAccess ? rank[actorAccess] : 0;

  return sections.map((section) => ({
    ...section,
    items: section.items.map((item) => {
      if (rank[item.access] <= actorRank) return item;
      return {
        ...item,
        visibility: "disabled" as const,
        reasonDisabled: actorAccess
          ? `Requires ${item.access} access.`
          : "Your access level could not be established for this workspace.",
      };
    }),
  }));
}

function isAccessLevel(value: string | null): value is NavigationItem["access"] {
  return value === "read" || value === "operate" || value === "admin";
}

function displayName(value: string): string {
  return value
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export async function handleWorkspaceDiscovery(request: Request, env: Env): Promise<Response> {
  // Identity arrives as trusted headers the Gateway derived from a verified
  // session. It is never client-authoritative, and it is never defaulted:
  // a missing tenant previously fell through to `iw-customer-zero`, which
  // silently resolved unauthenticated reads to the Customer Zero tenant.
  // OneAuth spec stop-ship #3 and §4.3 (One trust-boundary law).
  //
  // The workspace scope is the verified id the Gateway resolved from the
  // session (profile team/org, else the tenant's primary workspace — the same
  // rule as /workbench/actor). The envelope must echo it, not derive
  // `wsp_<tenant>`: the Console compares this value against its session and
  // answers 502 on a mismatch, which blocked every real workspace.
  const tenantId = request.headers.get("x-tenant-id");
  const userId = request.headers.get("x-user-id");
  const workspaceId = request.headers.get("x-workspace-id");
  const id = traceId();

  if (!tenantId || !userId || !workspaceId) {
    return new Response(
      JSON.stringify({
        contractVersion: "workspace-discovery.v1",
        traceId: id,
        error: "unresolved_principal",
        detail:
          "Workspace discovery requires a Gateway-verified tenant, actor and workspace scope. " +
          "No tenant or workspace is inferred or defaulted.",
      }),
      {
        status: 401,
        headers: { "content-type": "application/json", "cache-control": "no-store" },
      }
    );
  }

  const actorAccess = isAccessLevel(request.headers.get("x-actor-access"))
    ? (request.headers.get("x-actor-access") as NavigationItem["access"])
    : null;

  const bff = (env as any).BFF as Fetcher | undefined;
  let approvalsPending = 0;
  let approvalsUrgent = 0;
  let lastHydratedAt: string | undefined;
  let bffAvailable = false;
  let connectedTools: WorkspaceDiscoveryResponse["connectedTools"] = [];
  let capabilities: WorkspaceDiscoveryResponse["capabilities"] = [];
  let connectedToolsAvailable = false;
  let catalogAvailable = 0;
  let catalogResolved = false;
  let degradedCount = 0;

  if (bff) {
    try {
      const approvalRes = await bff.fetch(
        new Request(`http://bff/api/v1/workbench/approvals/summary`, {
          headers: { "x-tenant-id": tenantId, "x-user-id": userId },
        })
      );
      bffAvailable = approvalRes.ok;
      if (approvalRes.ok) {
        const approvalData = (await approvalRes.json()) as { pending?: number; urgent?: number };
        approvalsPending = Number(approvalData?.pending ?? 0);
        approvalsUrgent = Number(approvalData?.urgent ?? 0);
      }
    } catch {
      bffAvailable = false;
    }
  }

  try {
    const summary = await env.KNOWLEDGE?.fetch(
      new Request(`http://knowledge/v1/status`, {
        headers: { "x-tenant-id": tenantId },
      })
    );
    if (summary && summary.ok) {
      const data = (await summary.json()) as { lastHydratedAt?: string } | null;
      lastHydratedAt = data?.lastHydratedAt;
    }
  } catch {
    // best-effort continuity metadata
  }

  try {
    const evidence = await resolveConnectedEcosystemEvidence(env, { tenantId, userId });
    connectedTools = evidence.integrations
      .map((integration) => ({
        id: integration.provider,
        name: displayName(integration.provider),
        status: integration.health,
        capabilityIds: [...integration.activatedCapabilityIds].sort(),
      }))
      .sort((left, right) => left.name.localeCompare(right.name));
    capabilities = evidence.routes
      .map((route) => ({
        id: route.capabilityId,
        title: displayName(route.capabilityId),
        access: "operate",
      }))
      .sort((left, right) => left.title.localeCompare(right.title));
    // "connected" but not "active" is the degraded lane — the integration is
    // bound but its last evidence did not confirm a live provider session.
    degradedCount = evidence.integrations.filter(
      (integration) => integration.health !== "active"
    ).length;
    connectedToolsAvailable = true;
  } catch {
    // Discovery fails closed: unavailable activation evidence exposes no tools.
  }

  // The available-connector count comes from the Spine connector registry,
  // not a constant. Absence of the SPINE binding is reported as unresolved,
  // not as zero — "0 available" would falsely claim the catalog is empty.
  if (env.SPINE) {
    try {
      const registryRes = await env.SPINE.fetch(
        new Request("http://spine/api/v1/spine/connector_registry", {
          headers: { "x-tenant-id": tenantId },
        })
      );
      if (registryRes.ok) {
        const registry = (await registryRes.json()) as { count?: number; data?: unknown[] };
        catalogAvailable = Number.isFinite(registry?.count)
          ? Number(registry.count)
          : Array.isArray(registry?.data)
            ? registry.data.length
            : 0;
        catalogResolved = true;
      }
    } catch {
      catalogResolved = false;
    }
  }

  const payload: WorkspaceDiscoveryResponse = {
    navigation: projectNavigation(DEFAULT_NAV, actorAccess),
    projections: [
      { id: "inbox", route: "/inbox", state: "ready" },
      { id: "tasks", route: "/tasks", state: "ready" },
      { id: "approvals", route: "/approvals", state: approvalsPending > 0 ? "ready" : "pending" },
      { id: "communications", route: "/communications", state: "partial" },
      { id: "knowledge", route: "/knowledge", state: "partial" },
    ],
    connectors: {
      available: catalogAvailable,
      connected: connectedTools.length,
      degraded: degradedCount,
      syncRunning: 0,
    },
    connectedTools,
    capabilities,
    approvals: { pending: approvalsPending, urgent: approvalsUrgent },
    continuity: {
      freshness: lastHydratedAt ? "fresh" : "stale",
      lastHydratedAt,
      contextAvailable: Boolean(lastHydratedAt),
    },
    // No per-domain owner timestamps reach the Gateway yet, so covered domains
    // come back with unknown freshness rather than a hydration time posing as one.
    projectionSnapshot: composeProjectionSnapshot({
      snapshotId: `discovery-${id}`,
      projectionVersion: "workspace-discovery.v1",
      stateVersion: lastHydratedAt ?? "unhydrated",
      tenantId,
      workspaceId,
      traceId: id,
      capabilityIds: capabilities.map((capability) => capability.id),
      evidenceResolved: connectedToolsAvailable,
    }),
    health: {
      gateway: healthyStatus(true),
      spine: healthyStatus(Boolean(env.SPINE)),
      integrations: healthyStatus(Boolean(env.CONNECTOR) && connectedToolsAvailable),
    },
  };

  // Name what could not be resolved instead of returning a confident-looking
  // empty set. `capabilities: []` previously read as "you have none" when it
  // meant "nothing resolved them" — Architecture §2.1: unknown is a legitimate
  // answer the system must be able to give, and §8.2 keeps that distinction
  // visible rather than collapsing it into a default.
  // Name what could not be resolved instead of returning a confident-looking
  // empty set. `capabilities: []` previously read as "you have none" when it
  // meant "nothing resolved them" — Architecture §2.1: unknown is a legitimate
  // answer the system must be able to give, and §8.2 keeps that distinction
  // visible rather than collapsing it into a default.
  const errors: Record<string, string> = {};
  if (!bffAvailable) {
    errors.approvals = "Approval summary unavailable; counts shown are not authoritative.";
  }
  if (!connectedToolsAvailable) {
    errors.connectedTools = "Activated connected tools are temporarily unavailable.";
  }
  if (!catalogResolved) {
    errors.connectors = "Connector catalog count is unresolved; 'available' is not authoritative.";
  }
  if (payload.capabilities.length === 0) {
    errors.capabilities =
      "No capability resolver is wired to discovery yet. Absence here does not mean denial.";
  }

  const degraded = Object.keys(errors).length > 0;

  const body: PlatformResponse<WorkspaceDiscoveryResponse> = {
    contractVersion: "workspace-discovery.v1",
    traceId: id,
    tenantId,
    workspaceId,
    generatedAt: new Date().toISOString(),
    freshness: payload.continuity.freshness,
    state: degraded
      ? "degraded"
      : payload.continuity.contextAvailable && connectedToolsAvailable
        ? "ready"
        : "partial",
    data: payload,
    ...(Object.keys(errors).length > 0 ? { errors } : {}),
  };

  return new Response(JSON.stringify(body), {
    status: 200,
    headers: {
      "content-type": "application/json",
      // CORS is set by the Gateway entry point, which knows the allowed origin
      // and pairs it with Allow-Credentials. A wildcard here was both invalid
      // alongside credentials and wrong for a tenant-scoped response.
      "cache-control": "no-store",
      vary: "Origin",
    },
  });
}
