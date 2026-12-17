/**
 * Owning surfaces for the S001–S400 catalog.
 *
 * Adapted from NirmalPrinceJ/spineplatform commits 14268a2 and 1b8cfab.
 * A screen opens an existing route in the app that owns it: a path is a
 * Platform Console page, an absolute URL is a Workbench page. A screen with no
 * owning route stays missing. Nothing here grants access or invents a record.
 */

import { workbenchHref } from "../app-origins";

/** The Twin home lives in the Workbench (ADR-2026-11-26-04). */
export const TWIN_HOME_ROUTE = workbenchHref("/workspace/twin");

export type OwningSurface =
  | { kind: "auth"; mode: "login" | "signup"; href: string | null }
  | { kind: "onboarding"; href: string }
  | { kind: "connection-registry"; href: "/integrate" | "/integrate?view=connections" | "/health" }
  | { kind: "host-registration"; href: "/integrate/hosts" }
  | { kind: "marketplace-host"; href: "/integrate/marketplace" }
  | { kind: "marketplace-mcp"; href: "/capabilities/mcp-marketplace" | "/capabilities/mcp-pool" }
  | { kind: "approval-queue"; href: "/govern/approvals" | "/govern/policies" }
  | { kind: "tenant-config"; href: string }
  | { kind: "profile"; href: "/account" }
  | { kind: "platform-home"; href: "/" }
  | { kind: "workbench"; href: string }
  | { kind: "missing" };

const HOST_IDS = new Set(["S006", "S019", "S057", "S146", "S147", "S148", "S149", "S150"]);

const TENANT_CONFIG_HREFS: Record<string, string> = {
  S036: "/admin/organizations",
  S037: "/admin/organizations",
  S051: "/roles",
  S052: "/roles",
  S053: "/roles",
  S054: "/roles",
  S151: "/intelligence/models",
  S152: "/intelligence/models",
  S153: "/intelligence/models",
  S154: "/intelligence/models",
  S215: "/configuration",
  S225: "/pipelines",
  S228: "/pipelines/runs",
  S263: "/security",
  S265: "/configuration",
  S266: "/admin/billing",
  S267: "/admin/billing",
  S268: "/usage",
  S271: "/configuration",
};

/**
 * Workbench screens from 1b8cfab whose owning route exists. Personal and domain
 * work live in the Workbench (ADR-2026-11-26-04; Pure Platform plan, step 3),
 * so those screens open there; approvals and knowledge stay Console pages.
 */
const WORKBENCH_HREFS: Record<string, string> = {
  S277: TWIN_HOME_ROUTE,
  S354: workbenchHref("/workspace/my-work"),
  S356: "/govern/approvals",
  S368: "/context/knowledge",
  S385: workbenchHref("/workspace/work/account-success/accounts"),
  S386: workbenchHref("/workspace/work/account-success/accounts"),
  S392: workbenchHref("/workspace/work/account-success"),
  S398: "/govern/approvals",
};

function screenNumber(id: string): number {
  const match = /^S(\d+)$/.exec(id);
  return match ? Number(match[1]) : -1;
}

function screenKey(id: string): string {
  return id.trim().toUpperCase();
}

/**
 * Resolves the surface that owns a numbered screen.
 * Screens with no wired service in this console resolve to `{ kind: "missing" }`.
 */
export function resolveOwningSurface(screenId: string): OwningSurface {
  const key = screenKey(screenId);
  const num = screenNumber(key);

  if (key === "S026") return { kind: "platform-home", href: "/" };
  if (key === "S272") return { kind: "profile", href: "/account" };
  if (HOST_IDS.has(key)) return { kind: "host-registration", href: "/integrate/hosts" };
  if (num >= 1 && num <= 11) {
    if (key === "S003" || key === "S007") return { kind: "auth", mode: key === "S003" ? "signup" : "login", href: null };
    return { kind: "auth", mode: "login", href: "/login" };
  }
  if (num >= 12 && num <= 25) return { kind: "onboarding", href: workbenchHref("/onboarding") };
  if (num >= 56 && num <= 75) {
    if (key === "S056") return { kind: "connection-registry", href: "/integrate" };
    if (key === "S068") return { kind: "connection-registry", href: "/health" };
    return { kind: "connection-registry", href: "/integrate?view=connections" };
  }
  if (num >= 96 && num <= 110) return { kind: "marketplace-host", href: "/integrate/marketplace" };
  if (num >= 111 && num <= 145) {
    if (key === "S127") return { kind: "marketplace-mcp", href: "/capabilities/mcp-pool" };
    return { kind: "marketplace-mcp", href: "/capabilities/mcp-marketplace" };
  }
  if (num >= 231 && num <= 240) {
    if (key === "S231" || key === "S237") return { kind: "approval-queue", href: "/govern/policies" };
    return { kind: "approval-queue", href: "/govern/approvals" };
  }
  const tenantHref = TENANT_CONFIG_HREFS[key];
  if (tenantHref) return { kind: "tenant-config", href: tenantHref };
  const workbenchRoute = WORKBENCH_HREFS[key];
  if (workbenchRoute) return { kind: "workbench", href: workbenchRoute };
  return { kind: "missing" };
}

export function owningHref(surface: OwningSurface): string | null {
  switch (surface.kind) {
    case "auth":
      return surface.href;
    case "onboarding":
    case "connection-registry":
    case "host-registration":
    case "marketplace-host":
    case "marketplace-mcp":
    case "approval-queue":
    case "tenant-config":
    case "profile":
    case "platform-home":
    case "workbench":
      return surface.href;
    case "missing":
      return null;
    default: {
      const unreachable: never = surface;
      return unreachable;
    }
  }
}

export function owningLabel(surface: OwningSurface): string {
  switch (surface.kind) {
    case "auth":
      return surface.mode === "signup" ? "One Auth · create account" : "One Auth";
    case "onboarding":
      return "Workbench onboarding";
    case "connection-registry":
      return "Connection registry";
    case "host-registration":
      return "AI host registration";
    case "marketplace-host":
      return "Marketplace · host";
    case "marketplace-mcp":
      return "Marketplace · MCP";
    case "approval-queue":
      return "Approval queue";
    case "tenant-config":
      return "Tenant configuration";
    case "profile":
      return "Profile";
    case "platform-home":
      return "Platform Home";
    case "workbench":
      return "Workbench";
    case "missing":
      return "Missing service";
    default: {
      const unreachable: never = surface;
      return unreachable;
    }
  }
}

export function owningLede(surface: OwningSurface): string {
  switch (surface.kind) {
    case "auth":
      return "Sign in and create account. One Auth stays the only identity store.";
    case "onboarding":
      return "Workbench onboarding. A step is not marked complete from this page.";
    case "connection-registry":
      return "This tenant's connection registry. Connection is derived from the stored status and the last successful read. The other seven checks stay Not reported.";
    case "host-registration":
      return "AI host registration. A registered host is not marked connected, and no tool access is granted.";
    case "marketplace-host":
      return "External marketplace, host shelf. A catalog row is not a connection.";
    case "marketplace-mcp":
      return "External marketplace, MCP shelf. A catalog row is not a running server and grants no access.";
    case "approval-queue":
      return "The approval queue.";
    case "tenant-config":
      return "The tenant configuration that already saves.";
    case "profile":
      return "The signed-in profile. This page does not change appearance or notification settings.";
    case "platform-home":
      return "Platform Home. The catalog entry does not invent a second copy of the board.";
    case "workbench":
      return "The workbench route that already exists. This catalog does not grant access.";
    case "missing":
      return "Specified, not connected. No service owner is wired, so this screen does not invent a count, status, or sample record.";
    default: {
      const unreachable: never = surface;
      return unreachable;
    }
  }
}
