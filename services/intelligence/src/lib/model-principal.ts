/**
 * Model routing needs a principal. Internal callers pass the acting principal;
 * otherwise the service itself is the actor, which is the truthful identity for
 * a service-to-service request.
 *
 * Kept free of gateway imports so the worker entry can resolve a principal
 * without pulling the model bundle in eagerly.
 */
export function resolveModelPrincipal(
  getHeader: (name: string) => string | undefined
): string {
  return (
    getHeader("x-principal-id") ||
    getHeader("x-actor-id") ||
    "service:intelligence"
  );
}

/** Tenant and principal for a request, in the shape the routing authority needs. */
export function modelAuthorityFromRequest(request: Request): {
  tenantId: string;
  principalId: string;
} {
  return {
    tenantId: request.headers.get("x-tenant-id") || "default",
    principalId: resolveModelPrincipal(
      (name) => request.headers.get(name) ?? undefined
    ),
  };
}
