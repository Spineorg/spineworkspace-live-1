/** Identity is supplied only by the runtime's authenticated actor/owned Twin. */
export function continuityHeaders(
  env: { GATEWAY_CONNECTOR_AUTH_SECRET?: string },
  tenantId: string,
  userId?: string
): Record<string, string> | null {
  const secret = env.GATEWAY_CONNECTOR_AUTH_SECRET;
  if (!secret || !tenantId.trim()) return null;
  return {
    "cf-worker": "iw-agent-runtime",
    "x-iw-gateway-auth": secret,
    "x-tenant-id": tenantId,
    ...(userId ? { "x-user-id": userId } : {}),
  };
}
