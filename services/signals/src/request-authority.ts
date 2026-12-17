/** Internal Signals requests carry service authority plus one explicit tenant. */
export async function authorizeSignalRequest(
  request: Request,
  secret: string | undefined
): Promise<Response | null> {
  const url = new URL(request.url);
  if (request.method === "GET" && url.pathname === "/health") return null;
  if (!secret) return Response.json({ error: "service_authority_unavailable" }, { status: 503 });
  const supplied = request.headers.get("x-service-secret");
  if (!supplied) return Response.json({ error: "service_authority_required" }, { status: 401 });
  const encoder = new TextEncoder();
  const [expected, actual] = await Promise.all(
    [secret, supplied].map((value) => crypto.subtle.digest("SHA-256", encoder.encode(value)))
  );
  const left = new Uint8Array(expected),
    right = new Uint8Array(actual);
  let difference = 0;
  for (let index = 0; index < left.length; index++) difference |= left[index] ^ right[index];
  if (difference) return Response.json({ error: "service_authority_invalid" }, { status: 403 });
  const tenant = request.headers.get("x-tenant-id");
  if (!tenant?.trim()) return Response.json({ error: "tenant_required" }, { status: 400 });
  const claimed = [...url.searchParams.getAll("tenant_id"), ...url.searchParams.getAll("tenantId")];
  if (["POST", "PUT", "PATCH"].includes(request.method)) {
    let body: unknown;
    try {
      body = await request.clone().json();
    } catch {
      return Response.json({ error: "invalid_json" }, { status: 400 });
    }
    if (!body || typeof body !== "object" || Array.isArray(body))
      return Response.json({ error: "invalid_body" }, { status: 400 });
    const record = body as Record<string, unknown>;
    for (const key of ["tenant_id", "tenantId"])
      if (record[key] !== undefined) claimed.push(String(record[key]));
    const canonical = record.canonical_signal;
    if (canonical && typeof canonical === "object" && "tenant_id" in canonical)
      claimed.push(String(canonical.tenant_id));
    const required = url.pathname === "/signals/evaluate" ? record.tenantId : record.tenant_id;
    if (typeof required !== "string" || !required.trim())
      return Response.json({ error: "tenant_required" }, { status: 400 });
  }
  if (claimed.some((value) => value !== tenant))
    return Response.json({ error: "tenant_scope_conflict" }, { status: 403 });
  return null;
}

/** Explicit deployment-owned service → HTTPS endpoint policy; no arbitrary webhook URLs. */
export function authorizedSubscriberEndpoint(
  service: string,
  endpoint: string,
  policy: string | undefined
): string | null {
  if (!policy || !service || !endpoint) return null;
  try {
    const entries: unknown = JSON.parse(policy);
    if (
      !entries ||
      typeof entries !== "object" ||
      Array.isArray(entries) ||
      !Object.hasOwn(entries, service) ||
      (entries as Record<string, unknown>)[service] !== endpoint
    )
      return null;
    const url = new URL(endpoint);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      (url.port && url.port !== "443") ||
      !url.hostname.includes(".") ||
      /^[\d.]+$/.test(url.hostname) ||
      url.hostname.includes(":") ||
      /(?:^|\.)(?:localhost|local|internal|test|invalid)$/.test(url.hostname)
    )
      return null;
    return url.href === endpoint ? endpoint : null;
  } catch {
    return null;
  }
}
