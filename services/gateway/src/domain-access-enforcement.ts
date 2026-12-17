import {
  canonicalDomainIds,
  domainAccessPolicy,
  effectiveDomainAccess,
  MANAGED_DOMAIN_CATALOG,
  resolveRequestedDomain,
} from "@spineworkspace/workbench-config";
const reply = (error: string, status: number) =>
  Response.json({ error }, { status, headers: { "cache-control": "private, no-store" } });
const decodedPath = (path: string) => {
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};
export function isDomainAccessControlledPath(path: string): boolean {
  return /^\/api\/v1\/(?:projections(?:\/|$)|spine\/(?:kpis|signals|work|workbench)(?:\/|$)|context:fetch$|cognitive\/twin\/(?:ask|assign|chat|signals|plans)(?:\/|$)|workbench\/(?:capabilities|capability-plans)(?:\/|$))/.test(
    decodedPath(path)
  );
}
const canonical = (value: string | null | undefined) => {
  if (!value) return null;
  // These are retained canonical KPI domains, not additional grant identifiers.
  const kpi: Record<string, string> = {
    CustomerSuccess: "account-success",
    Executive: "founder",
    People: "humanresources",
    Engineering: "productengineering",
    Platform: "productengineering",
  };
  const id = kpi[value] ?? canonicalDomainIds([value])[0];
  return id && (id === "personal" || MANAGED_DOMAIN_CATALOG.some((entry) => entry.id === id))
    ? id
    : null;
};
/** A narrowing gate, called only after Gateway identity and workspace resolution.
 * Explicit membership policy is consulted afresh. It never replaces canonical
 * row/field authorization, approval, or provider permission checks.
 */
export async function enforceDomainAccess(
  request: Request,
  db: D1Database,
  scope: { tenantId: string; actorId: string; workspaceId: string }
): Promise<Response | null> {
  const url = new URL(request.url),
    path = decodedPath(url.pathname);
  const projection = path === "/api/v1/projections" || path.startsWith("/api/v1/projections/");
  const canonicalRead = /^\/api\/v1\/spine\/(kpis|signals|work)(?:\/|$)/.test(path);
  const twin = /^\/api\/v1\/cognitive\/twin\/(ask|assign|chat|signals|plans)(?:\/|$)/.test(path);
  const capabilities = /^\/api\/v1\/workbench\/(capabilities|capability-plans)(?:\/|$)/.test(path);
  if (!isDomainAccessControlledPath(path)) return null;
  try {
    const member = await db
      .prepare(
        `SELECT m.role,m.metadata FROM tenant_users m JOIN tenants t ON t.id=m.tenant_id
      JOIN workspaces w ON w.tenant_id=t.id AND w.id=? WHERE m.tenant_id=?
      AND (m.principal_id=? OR (m.id=? AND COALESCE(m.principal_id,'')=''))
      AND m.status='active' AND t.status='active'`
      )
      .bind(scope.workspaceId, scope.tenantId, scope.actorId, scope.actorId)
      .first<{ role: string; metadata: string | null }>();
    if (!member) return reply("domain_membership_required", 403);
    const policy = domainAccessPolicy(member.metadata);
    if (policy === null) return null; // Existing membership semantics until an explicit decision exists.
    if (policy === "invalid") return reply("domain_policy_invalid", 403);
    if (path === "/api/v1/spine/workbench" || path.startsWith("/api/v1/spine/workbench/"))
      return reply("domain_evidence_not_supported", 409);
    const canonicalSelector =
      path === "/api/v1/spine/work"
        ? url.searchParams.get("department")
        : url.searchParams.get("domain");
    if (canonicalRead && (!canonicalSelector || url.searchParams.get("mine") === "true"))
      return reply("domain_scope_required", 409);
    const pathDomain = /^\/api\/v1\/projections\/(?:compose|department)\/([^/]+)\/?$/.exec(
      path
    )?.[1];
    let originHost: string | null = null;
    try {
      originHost = new URL(request.headers.get("origin") || "").hostname;
    } catch {
      /* A missing Origin does not provide a domain hint. */
    }
    const requested =
      (canonicalRead ? canonicalSelector : null) ??
      url.searchParams.get("projection") ??
      url.searchParams.get("domain") ??
      request.headers.get("x-spine-domain") ??
      request.headers.get("x-iw-projection-hint") ??
      pathDomain ??
      resolveRequestedDomain({ host: originHost }).domain;
    const requestedId = requested ? canonical(requested) : null;
    if (requested && !requestedId) return reply("domain_not_authorized", 403);
    const selectors = [
      url.searchParams.get("projection"),
      url.searchParams.get("domain"),
      url.searchParams.get("department"),
      request.headers.get("x-spine-domain"),
      request.headers.get("x-iw-projection-hint"),
      pathDomain,
    ].filter((value): value is string => !!value);
    if (selectors.some((value) => !canonical(value))) return reply("domain_not_authorized", 403);
    if (new Set(selectors.map(canonical)).size > 1) return reply("domain_context_changed", 409);
    if (pathDomain && canonical(pathDomain) !== requestedId)
      return reply("domain_context_changed", 409);
    let domain = requestedId;
    // Read projections filter the exact requested domain at the owning reader.
    // Unscoped aggregate reads could otherwise include a revoked domain.
    if (projection || canonicalRead) {
      if (!domain) return reply("domain_scope_required", 409);
      if (projection && domain === "personal") return null;
    } else {
      // A caller header may request a lens, but cannot retarget a prepared Work
      // action. Match the durable active context used by the capability owner.
      const active = await db
        .prepare(
          `SELECT route,department FROM active_work_context
        WHERE tenant_id=? AND user_id=? AND expires_at>? LIMIT 1`
        )
        .bind(scope.tenantId, scope.actorId, new Date().toISOString())
        .first<{ route: string | null; department: string | null }>();
      const routeDomain = active?.route?.startsWith("/workspace/personal/")
        ? "personal"
        : active?.route
          ? /^\/workspace\/work\/([^/?#]+)(?:\/|$)/.exec(active.route)?.[1]
          : null;
      const selected = canonical(routeDomain) ?? canonical(active?.department);
      if (!selected) return reply("domain_context_required", 409);
      if (
        routeDomain &&
        canonical(active?.department) &&
        canonical(routeDomain) !== canonical(active?.department)
      )
        return reply("domain_context_changed", 409);
      if (domain && selected !== domain) return reply("domain_context_changed", 409);
      domain = selected;
      if (domain === "personal") return null;
    }
    const role = effectiveDomainAccess(member.role, member.metadata, domain);
    if (role === "revoked") return reply("domain_not_authorized", 403);
    const writes =
      (capabilities &&
        request.method !== "GET" &&
        !path.endsWith("/resolve") &&
        !path.endsWith("/cancel")) ||
      (twin && (path.endsWith("/assign") || path.endsWith("/chat")));
    if (writes && role !== "contributor") return reply("domain_contributor_required", 403);
    // Validate caller aliases consistently with the entry/workbench resolver.
    if (requested && !resolveRequestedDomain({ param: domain }).known)
      return reply("domain_not_authorized", 403);
    return null;
  } catch {
    return reply("domain_authority_unavailable", 503);
  }
}
