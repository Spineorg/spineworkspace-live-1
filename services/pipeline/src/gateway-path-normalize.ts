/**
 * Gateway forwards `/api/v1/pipeline/v1/spine/*` without stripping the prefix.
 * Workbench BFF uses that public path; Pipeline handlers are registered on `/v1/spine/*`.
 */

export function normalizeGatewayPipelinePath(pathname: string): string {
  const gatewayCanonicalPrefix = "/api/v1/pipeline/v1";
  if (pathname === gatewayCanonicalPrefix || pathname.startsWith(`${gatewayCanonicalPrefix}/`)) {
    return pathname.slice("/api/v1/pipeline".length) || "/";
  }
  return pathname;
}
