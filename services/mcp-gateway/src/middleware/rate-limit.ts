/**
 * Rate Limiting Middleware
 *
 * Uses Cloudflare's native rate limiting and KV for distributed rate limiting
 */

export async function rateLimitMiddleware(request: Request, env: Env): Promise<void> {
  const cache = env.MCP_CACHE as KVNamespace;
  const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";

  const key = `rate-limit:${clientIp}`;
  const current = (await cache.get<number>(key, "json")) || 0;
  const limit = 1000; // requests per minute

  if (current >= limit) {
    throw new Error(`Rate limit exceeded: ${current}/${limit} requests`);
  }

  await cache.put(key, JSON.stringify(current + 1), {
    expirationTtl: 60,
  });
}

interface Env {
  MCP_CACHE: KVNamespace;
}
