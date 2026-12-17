import type { Context, Next } from 'hono'

const developmentOrigins = [
  'http://localhost:3001',
  'http://localhost:3002',
  'http://localhost:3004',
  'http://localhost:5173',
  'http://127.0.0.1:3001',
  'http://127.0.0.1:3002',
  'http://127.0.0.1:3004',
  'http://127.0.0.1:5173',
]

export function workbenchOrigins(env: NodeJS.ProcessEnv = process.env) {
  const configured = (env.WORKBENCH_ORIGINS ?? '')
    .split(',')
    .map(value => value.trim())
    .filter(Boolean)
  if (configured.length > 0) return configured
  if (env.NODE_ENV === 'production' || env.REPLIT_DEPLOYMENT === '1') return []
  return developmentOrigins
}

export async function workbenchCors(c: Context, next: Next) {
  const origin = c.req.header('origin')
  const allowed = workbenchOrigins()
  c.header('vary', 'Origin')
  if (origin && origin !== new URL(c.req.url).origin && !allowed.includes(origin)) {
    return c.json({ error: 'origin_forbidden' }, 403)
  }
  if (origin) {
    c.header('access-control-allow-origin', origin)
    c.header('access-control-allow-headers', 'Authorization, Content-Type, X-Correlation-ID, Idempotency-Key')
    c.header('access-control-allow-methods', 'GET, POST, OPTIONS')
  }
  if (c.req.method === 'OPTIONS') return c.body(null, 204)
  await next()
  // Adapters such as tRPC return their own Response and do not inherit Hono's
  // prepared headers. Apply the same allowlist to that final response as well.
  const vary = (c.res.headers.get('vary') ?? '').split(',').map(value => value.trim()).filter(Boolean)
  if (!vary.some(value => value.toLowerCase() === 'origin')) vary.push('Origin')
  c.header('vary', vary.join(', '))
  if (origin) {
    c.header('access-control-allow-origin', origin)
    c.header('access-control-allow-headers', 'Authorization, Content-Type, X-Correlation-ID, Idempotency-Key')
    c.header('access-control-allow-methods', 'GET, POST, OPTIONS')
  }
}
