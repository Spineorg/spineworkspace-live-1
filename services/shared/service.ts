import { Hono } from 'hono'
import { serve } from '@hono/node-server'

export type ServiceDefinition = { name: string; version: string; owner: string; contract: string }
export function createService(definition: ServiceDefinition) {
  const app = new Hono()
  const observedAt = process.env.SERVICE_OBSERVED_AT || null
  app.get('/health', c => c.json({ service: definition.name, status: 'declared', observed: Boolean(observedAt), observedAt, version: definition.version }))
  app.get('/health/ready', c => c.json({ service: definition.name, status: observedAt ? 'healthy' : 'not_observed', observedAt, evidence: observedAt ? 'observed' : 'declaration_only' }))
  app.get('/api/v1/service/info', c => c.json({ ...definition, evidence: 'declared', observation: observedAt ? { state: 'observed', at: observedAt } : { state: 'not_observed' } }))
  return app
}

export function startService(app: Hono, defaultPort: number) {
  if (process.env.NODE_ENV !== 'production') return
  const port = Number(process.env.PORT || defaultPort)
  serve({ fetch: app.fetch, port }, () => console.log(`Service listening on http://localhost:${port}`))
}
