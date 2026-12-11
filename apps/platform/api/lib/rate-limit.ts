import type { Context, Next } from 'hono'
import type { HttpBindings } from '@hono/node-server'

type RateLimitOptions = {
  windowMs: number
  limit: number
  keyPrefix?: string
}

type Bucket = { count: number; resetAt: number }

function requestAddress(c: Context<{ Bindings: HttpBindings }>) {
  if (process.env.TRUST_PROXY_HEADERS === '1') {
    const forwarded = c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0]
    if (forwarded?.trim()) return forwarded.trim().slice(0, 128)
  }
  return c.env?.incoming?.socket?.remoteAddress ?? 'local'
}

export function createRateLimit(options: RateLimitOptions) {
  const buckets = new Map<string, Bucket>()
  const prefix = options.keyPrefix ?? 'api'

  return async function rateLimit(c: Context<{ Bindings: HttpBindings }>, next: Next) {
    const now = Date.now()
    if (buckets.size > 10_000) {
      for (const [key, bucket] of buckets) {
        if (bucket.resetAt <= now) buckets.delete(key)
      }
      if (buckets.size > 10_000) buckets.clear()
    }

    const key = `${prefix}:${requestAddress(c)}`
    const current = buckets.get(key)
    const bucket = current && current.resetAt > now
      ? current
      : { count: 0, resetAt: now + options.windowMs }
    buckets.set(key, bucket)

    const retryAfter = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000))
    c.header('x-ratelimit-limit', String(options.limit))
    c.header('x-ratelimit-reset', String(Math.ceil(bucket.resetAt / 1000)))
    if (bucket.count >= options.limit) {
      c.header('retry-after', String(retryAfter))
      c.header('x-ratelimit-remaining', '0')
      return c.json({ state: 'rate_limited', reason: 'too_many_requests' }, 429)
    }

    bucket.count += 1
    c.header('x-ratelimit-remaining', String(Math.max(0, options.limit - bucket.count)))
    await next()
  }
}
