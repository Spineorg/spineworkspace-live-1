import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { fetchRequestHandler } from '@trpc/server/adapters/fetch'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { appRouter } from './router'
import { createContext } from './context'
import { log } from './lib/logger'
import { REQUEST_ID_HEADER, runWithRequestId } from './lib/requestcontext'

const app = new Hono()

app.use('*', async (c, next) => {
  const requestId = crypto.randomUUID()
  return runWithRequestId(requestId, async () => {
    await next()
    c.res.headers.set('x-content-type-options', 'nosniff')
    c.res.headers.set('referrer-policy', 'no-referrer')
    c.res.headers.set(REQUEST_ID_HEADER, requestId)
  })
})
app.use('/api/trpc/*', bodyLimit({ maxSize: 1024 * 1024, onError: c => c.body(null, 413) }))

app.get('/health', c => c.json({ service: 'service-management', status: 'declared', evidence: 'process_observation' }))
app.get('/health/ready', c => c.json({ service: 'service-management', status: 'healthy', evidence: 'process_observation', observedAt: new Date().toISOString() }))
app.use('/api/trpc/*', async c => fetchRequestHandler({ endpoint: '/api/trpc', req: c.req.raw, router: appRouter, createContext }))
app.all('/api/*', c => c.json({ error: 'Not Found' }, 404))
app.onError((error, c) => {
  log.error('service_management_request_failed', {
    method: c.req.method,
    path: c.req.path,
    error: error instanceof Error ? error.message : 'unknown',
    stack: error instanceof Error ? error.stack : undefined,
  })
  return c.json({ error: 'Internal Server Error' }, 500)
})

if (process.env.NODE_ENV === 'production') {
  app.use('*', serveStatic({ root: 'dist/public' }))
  app.get('*', serveStatic({ path: 'dist/public/index.html' }))
  const port = Number(process.env.PORT || 3000)
  serve({ fetch: app.fetch, port }, () => console.log(`Service Management listening on http://localhost:${port}`))
}

export default app
