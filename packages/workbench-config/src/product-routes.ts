import type { WorkbookDomainId } from "./workbook-view-catalog";
import { domainWorkRoute } from "./domain-shell-ia";
import { ORG_SPINE_DOMAINS } from "./work-profile";
import { defaultViewForProjection } from "./solution-entry-contract";

/** Browser destinations only. Service URLs and authorization remain separate contracts. */
export const PRODUCT_AREAS = [
  { id: "home", label: "Home", href: "/workspace/home" },
  { id: "recents", label: "Recents", href: "/workspace/recents" },
  { id: "personal", label: "Personal", href: "/workspace/personal" },
  { id: "communications", label: "Communications", href: "/workspace/communications" },
  { id: "work", label: "My Work", href: "/workspace/work" },
  { id: "twin", label: "My Twin", href: "/workspace/twin" },
  { id: "platform", label: "Platform", href: "/platform" },
  { id: "admin", label: "Admin", href: "/admin" },
  { id: "profile", label: "Profile", href: "/workspace/profile" },
] as const;

/** Workbook primary modes. Rendering and capability availability are resolved by the authorized runtime. */
export const WORKBENCH_MODES = [
  { id: "workbench", label: "Workbench" },
  { id: "table", label: "Table" },
  { id: "canvas", label: "Canvas" },
  { id: "documents", label: "Documents" },
  { id: "graph", label: "Graph" },
  { id: "analytics", label: "Analytics" },
  { id: "automations", label: "Automations" },
  { id: "twin", label: "Twin" },
] as const;

export type WorkbenchMode = (typeof WORKBENCH_MODES)[number]["id"];

export function canonicalWorkbenchMode(value?: string | null): WorkbenchMode | null {
  if (!value) return "workbench";
  const legacy: Record<string, WorkbenchMode> = {
    view: "workbench",
    document: "documents",
    database: "table",
    library: "documents",
  };
  return WORKBENCH_MODES.find((mode) => mode.id === value)?.id ?? legacy[value] ?? null;
}

/** A mode changes presentation only; all route, scope, entity and Work context stays intact. */
export function workbenchModePath(value: string, mode: WorkbenchMode): string | null {
  const canonical = canonicalProductPath(value);
  if (!canonical || !WORKBENCH_MODES.some((candidate) => candidate.id === mode)) return null;
  const url = new URL(canonical, "https://product.invalid");
  if (!/^\/workspace\/(?:work|my-work|inbox|tasks|queue|approvals|notifications|favorites)(?:\/|$)/.test(url.pathname)) return null;
  url.searchParams.set("mode", mode);
  url.searchParams.delete("surface");
  return url.pathname + url.search + url.hash;
}

export const BUSINESS_DOMAINS: readonly {
  id: WorkbookDomainId;
  slug: string;
  label: string;
  projectionId: string | null;
  projections: readonly string[];
}[] = [
  {
    id: "executive",
    slug: "executive",
    label: "Executive",
    projectionId: "founderops",
    projections: ["founderops", "founder", "business-intelligence"],
  },
  {
    id: "sales",
    slug: "sales",
    label: "Sales",
    projectionId: "sales",
    projections: ["sales", "salesops", "leads"],
  },
  {
    id: "revops",
    slug: "revops",
    label: "Revenue Operations",
    projectionId: "revops",
    projections: ["revops"],
  },
  {
    id: "customer_success",
    slug: "customer-success",
    label: "Customer Success",
    projectionId: "account-success",
    projections: ["account-success", "technical-account-success", "cs"],
  },
  {
    id: "support",
    slug: "support",
    label: "Support",
    projectionId: "support",
    projections: ["support"],
  },
  {
    id: "marketing",
    slug: "marketing",
    label: "Marketing",
    projectionId: "marketing",
    projections: ["marketing", "content", "campaigns", "brandstore"],
  },
  {
    id: "finance",
    slug: "finance",
    label: "Finance",
    projectionId: "finance",
    projections: ["finance"],
  },
  {
    id: "operations",
    slug: "operations",
    label: "Operations",
    projectionId: "operations",
    projections: [
      "operations",
      "businessops",
      "bizops",
      "ops",
      "service",
      "book-of-records",
      "orgmemory",
      "knowledge-management",
      "procurement",
    ],
  },
  {
    id: "product",
    slug: "product",
    label: "Product",
    projectionId: "product",
    projections: ["product"],
  },
  {
    id: "engineering",
    slug: "engineering",
    label: "Engineering",
    projectionId: "productengineering",
    projections: ["productengineering", "engineering", "product-engineering", "it-admin"],
  },
  {
    id: "people",
    slug: "people",
    label: "People",
    projectionId: "humanresources",
    projections: ["humanresources"],
  },
  { id: "legal", slug: "legal", label: "Legal", projectionId: "legal", projections: ["legal"] },
  { id: "platform", slug: "platform", label: "Platform", projectionId: null, projections: [] },
];

export function resolveDomainRoute(
  domain: string,
  projection?: string | null
): { domainId: WorkbookDomainId; projectionId: string | null } | null {
  const definition = BUSINESS_DOMAINS.find((item) => item.slug === domain || item.id === domain);
  if (!definition || (projection && !definition.projections.includes(projection))) return null;
  return { domainId: definition.id, projectionId: projection || definition.projectionId };
}

function domainHomeView(projection: string): string {
  return ORG_SPINE_DOMAINS.find((domain) => domain.id === projection)?.homeView
    ?? defaultViewForProjection(projection);
}

/** Pick only a session-reported lens for the domain door; the loader reauthorizes it. */
export function domainEntryPath(
  domain: string,
  accessible: readonly string[],
  current?: string | null
): string | null {
  const definition = BUSINESS_DOMAINS.find((item) => item.slug === domain || item.id === domain);
  if (!definition) return null;
  const granted = definition.projections.filter((projection) => accessible.includes(projection));
  const lens =
    current && granted.includes(current)
      ? current
      : definition.projectionId && granted.includes(definition.projectionId)
        ? definition.projectionId
        : granted[0];
  if (!lens) return null;
  return domainViewPath(definition.slug, domainHomeView(lens), lens);
}

export function domainViewPath(domain: string, view: string, projection?: string | null): string {
  const definition = BUSINESS_DOMAINS.find(
    (item) => item.slug === domain || item.id === domain || item.projections.includes(domain)
  );
  if (!definition || !/^[a-z0-9][a-z0-9-]*(\/[a-z0-9][a-z0-9-]*)*$/.test(view))
    throw new Error("Invalid domain view route");
  const lens = projection ?? (definition.projections.includes(domain) ? domain : definition.projectionId);
  if (!lens || !definition.projections.includes(lens))
    throw new Error("Projection does not belong to domain");
  return domainWorkRoute(lens, view);
}

export const LEGACY_PRODUCT_ROUTES: Readonly<Record<string, string>> = {
  "/workspace/canvas": "/work?mode=canvas",
  "/workspace/documents": "/work?mode=documents",
  "/workspace/database": "/work?mode=table",
  "/workspace/graph": "/work?mode=graph",
  "/workspace": "/work",
  "/workspace/home": "/home",
  "/workspace/my-work": "/work",
  "/workspace/work": "/work",
  "/workspace/workbench": "/work",
  "/workbench": "/work",
  "/workbenches": "/work",
  "/app": "/home",
  "/workspace/work/home": "/home",
  "/work/home": "/home",
  "/workspace/recent-work": "/recents",
  "/workspace/recents": "/recents",
  "/recent-work": "/recents",
  "/workspace/inbox": "/work/inbox",
  "/inbox": "/work/inbox",
  "/workspace/tasks": "/work/tasks",
  "/tasks": "/work/tasks",
  "/workspace/queue": "/work/queue",
  "/queue": "/work/queue",
  "/workspace/approvals": "/work/approvals",
  "/approvals": "/work/approvals",
  "/workspace/notifications": "/work/notifications",
  "/notifications": "/work/notifications",
  "/workspace/favorites": "/work/favorites",
  "/favorites": "/work/favorites",
  "/workspace/admin": "/admin",
  "/workspace/platform": "/platform",
  "/workspace/ecosystem": "/platform/connected-ecosystem",
  "/workspace/spine-network": "/platform/mcp",
  "/workspace/settings": "/profile",
  "/brainstorming": "/personal/brainstorming",
  "/platform/activation-hub": "/platform/activation",
  "/platform/ecosystem": "/platform/connected-ecosystem",
  "/platform/mcp-pool": "/platform/mcp",
  "/platform/agents": "/platform/ai-models",
  "/platform/capabilities": "/platform/capability-manager",
  "/platform/integrations": "/platform/integration-manager",
  "/platform/connectors": "/platform/integration-manager",
};

function localUrl(value?: string | null): URL | null {
  if (
    !value ||
    !value.startsWith("/") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    [...value].some((character) => character.charCodeAt(0) <= 32 || character.charCodeAt(0) === 127)
  )
    return null;
  const path = value.split(/[?#]/, 1)[0];
  if (/%2f|%5c|%00/i.test(path)) return null;
  try {
    const url = new URL(value, "https://product.invalid");
    return url.origin === "https://product.invalid" && url.pathname === path ? url : null;
  } catch {
    return null;
  }
}

const SHARED_WORK_ROUTES = ["inbox", "tasks", "queue", "approvals", "notifications", "favorites", "accounts", "templates"];

/** Resolve old product-area aliases into paths the current Web app serves. */
function servedProductPath(path: string): string {
  for (const shared of SHARED_WORK_ROUTES) {
    const prefix = `/work/${shared}`;
    if (path === prefix || path.startsWith(`${prefix}/`)) return `/workspace/${path.slice("/work/".length)}`;
  }
  const prefixes = ["home", "recents", "personal", "communications", "work", "twin", "profile"];
  for (const area of prefixes) {
    const prefix = `/${area}`;
    if (path === prefix || path.startsWith(`${prefix}/`)) return `/workspace${path}`;
  }
  return path;
}

/** Normalize entry hints, never authorization. Unknown or unsafe destinations are rejected. */
export function canonicalProductPath(value?: string | null): string | null {
  const url = localUrl(value);
  if (!url) return null;
  let path = url.pathname.replace(/\/$/, "") || "/";
  let target = LEGACY_PRODUCT_ROUTES[path];
  // Earlier mode links grouped projections below /work/domains, which the
  // current Next redirect forwards to an unrecognized "domains" view. Decode
  // the group/lens once and retain the explicit projection in the served path.
  const grouped = path.match(/^\/(?:workspace\/)?work\/domains\/([^/]+)(?:\/(.+))?$/);
  if (grouped) {
    const resolved = resolveDomainRoute(grouped[1], url.searchParams.get("projection"));
    if (!resolved?.projectionId) return null;
    try {
      target = domainViewPath(grouped[1], grouped[2] ?? domainHomeView(resolved.projectionId), resolved.projectionId);
    } catch { return null; }
  } else if (/^\/(?:workspace\/)?work\/domains(?:\/|$)/.test(path)) {
    return null;
  }
  const bareProjection = path.match(/^\/(?:workspace\/)?work\/([^/]+)$/);
  if (
    !target &&
    bareProjection &&
    BUSINESS_DOMAINS.some((domain) => domain.projections.includes(bareProjection[1]))
  ) {
    const projection = bareProjection[1];
    target = domainViewPath(
      projection,
      domainHomeView(projection)
    );
  }
  const legacyDomain = path.match(/^\/(?:workspace\/)?work\/(?!domains\/)([^/]+)\/(.+)$/);
  if (!target && legacyDomain) {
    try {
      target = domainViewPath(legacyDomain[1], legacyDomain[2]);
    } catch {
      /* normal product child, or unknown */
    }
  }
  if (!target && path.startsWith("/workspace/")) {
    path = path.slice("/workspace".length);
    if (/^\/(accounts|templates)(\/|$)/.test(path)) path = `/work${path}`;
    target = path;
  }
  if (!target && path.startsWith("/app/")) target = "/home";
  const resolved = new URL(target ?? path, url.origin);
  resolved.pathname = servedProductPath(resolved.pathname);
  if (
    !PRODUCT_AREAS.some(
      (area) => resolved.pathname === area.href || resolved.pathname.startsWith(`${area.href}/`)
    ) && !SHARED_WORK_ROUTES.some((area) => resolved.pathname === `/workspace/${area}` || resolved.pathname.startsWith(`/workspace/${area}/`))
  )
    return null;
  const aliasKeys = new Set(resolved.searchParams.keys());
  for (const [key, value] of url.searchParams)
    if (!aliasKeys.has(key)) resolved.searchParams.append(key, value);
  resolved.hash = url.hash;
  return resolved.pathname + resolved.search + resolved.hash;
}

export type CompatibilityApp =
  | "auth"
  | "activation"
  | "connector"
  | "one-access"
  | "one-access-console"
  | "platform"
  | "platform-console";

/** Legacy browser hosts only; APIs, OAuth callbacks and well-known protocol metadata are excluded. */
export function compatibilityDestination(app: CompatibilityApp, value: string): string | null {
  const url = localUrl(value);
  if (!url || /^\/(api|\.well-known|oauth|callback|mcp)(\/|$)/.test(url.pathname)) return null;
  const leaf = url.pathname.replace(/^\/+|\/+$/g, "");
  let target: string;
  if (app === "auth" || app === "one-access") {
    const routes: Record<string, string> = {
      "": "/login",
      login: "/login",
      "sign-in": "/login",
      signup: "/signup",
      "sign-up": "/signup",
      consent: "/auth/consent",
      sessions: "/profile/sessions",
      security: "/profile/security",
      activity: "/profile/activity",
      providers: "/platform/access/providers",
      clients: "/platform/access/clients",
      grants: "/platform/access/grants",
    };
    target = routes[leaf] ?? "/platform/access";
  } else if (app === "activation")
    target =
      leaf === "readiness"
        ? "/platform/activation"
        : leaf === "complete"
          ? "/onboarding/complete"
          : "/onboarding";
  else if (app === "platform-console") target = `/platform/console${leaf ? `/${leaf}` : ""}`;
  else if (app === "one-access-console") target = `/platform/access${leaf ? `/${leaf}` : ""}`;
  else if (app === "connector") target = `/platform/connected-ecosystem${leaf ? `/${leaf}` : ""}`;
  else {
    const shared: Record<string, string> = {
      "": "/platform",
      "my-work": "/work",
      workbench: "/work",
      workspace: "/home",
      communications: "/communications",
      onboarding: "/onboarding",
      settings: "/profile",
      tenants: "/platform/console/organizations",
      "admin/tenants": "/platform/console/organizations",
      admin: "/platform/console",
      "network/mcp": "/platform/mcp",
      network: "/platform/mcp",
      connectors: "/platform/connected-ecosystem/connections",
      marketplace: "/platform/connected-ecosystem/marketplace",
      approvals: "/platform/console/approvals",
    };
    target =
      shared[leaf] ??
      (leaf.startsWith("admin/") ? `/platform/${leaf.slice(6)}` : `/platform/${leaf}`);
  }
  const resolved = new URL(target, url.origin);
  resolved.search = url.search;
  resolved.hash = url.hash;
  return resolved.pathname + resolved.search + resolved.hash;
}
