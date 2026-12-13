import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { z } from 'zod'
import { SOURCE_REVIEW_ROLES } from '../../../../services/knowledge/src/authority-contract'
import { deliveryRegistration, deliveryRequestSchema, prepareKnowledgeDelivery, publicDelivery,
  type DeliveryAuthority, type DeliverySourceRegistration, type KnowledgeDeliveryQueue } from '../../../../services/knowledge/src/sync/delivery'
import { knowledgeSourceSchema } from '../../../../services/knowledge/src/sync/contracts'
import { workbenchCors } from '../lib/workbench-cors'
import { unconfiguredKnowledgeAuthority, type KnowledgeReadOptions } from './knowledge-read'

export type KnowledgeDeliveryRouteOptions = {
  queue?: KnowledgeDeliveryQueue; sources?: DeliverySourceRegistration[]
  resolveAuthority?: KnowledgeReadOptions['resolveAuthority']; authorizeActor?: DeliveryAuthority
  /** Best-effort wake follows committed enqueue; restart recovery is independent. */
  wake?: () => void | Promise<void>; now?: () => number
}
async function validSignature(body: string, signature: string | undefined, secret: string) {
  if (!signature || !/^sha256=[a-f0-9]{64}$/.test(signature) || secret.length < 16) return false
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify'])
  const expected = Uint8Array.from(signature.slice(7).match(/../g)!, hex => parseInt(hex, 16))
  return crypto.subtle.verify('HMAC', key, expected, new TextEncoder().encode(body))
}
const pushSchema = z.object({
  ref: z.string().regex(/^refs\/heads\/[A-Za-z0-9][A-Za-z0-9._/-]*$/),
  after: z.string().regex(/^[a-f0-9]{40}$/).refine(value => value !== '0'.repeat(40)),
  deleted: z.literal(false), forced: z.literal(false).optional(),
  repository: z.object({ id: z.number().int().positive(), full_name: z.string().min(1).max(200) }),
})
const knownConflict = (error: unknown) => error instanceof Error && ['knowledge_delivery_payload_conflict', 'repository_snapshot_changed'].includes(error.message)

/** Registration chooses repository/scope/paths/ACL/approvals. GitHub supplies a
 * signed wake hint for that registered immutable head, never source content. */
export function createKnowledgeDeliveryRoutes(options: KnowledgeDeliveryRouteOptions = {}) {
  const app = new Hono()
  const sources = options.sources ?? []
  const resolveAuthority = options.resolveAuthority ?? unconfiguredKnowledgeAuthority
  const now = options.now ?? Date.now
  for (const path of ['/api/knowledge/sources/:sourceId/deliveries', '/api/knowledge/sources/:sourceId/deliveries/:deliveryId', '/api/knowledge/webhooks/:tenantId/:workspaceId/:sourceId/github']) {
    app.use(path, workbenchCors)
    app.use(path, bodyLimit({ maxSize: 64 * 1024, onError: c => c.json({ error: 'request_too_large' }, 413) }))
  }
  const authorized = async (request: Request, sourceId: string) => {
    const resolved = await resolveAuthority(request)
    if (!resolved.ok) return resolved
    const { authority } = resolved
    const registration = sources.find(item => item.source.sourceId === sourceId && item.source.tenantId === authority.tenantId && item.source.workspaceId === authority.workspaceId)
    if (!registration || !registration.synchronizerActorIds.includes(authority.userId) || !(SOURCE_REVIEW_ROLES as readonly string[]).includes(authority.role)) return { ok: false as const, status: 403 as const, code: 'repository_sync_forbidden' }
    return { ok: true as const, authority, registration }
  }
  const wake = async () => { try { await options.wake?.(); return Boolean(options.wake) } catch { return false } }
  const enqueue = async (payload: Awaited<ReturnType<typeof prepareKnowledgeDelivery>>) => {
    try { return await options.queue!.enqueue(payload, { now: now() }) }
    catch (error) {
      // A commit acknowledgement can fail after the job became durable. A wake
      // is safe even after rollback and prevents such a job waiting for restart.
      await wake()
      throw error
    }
  }
  app.post('/api/knowledge/sources/:sourceId/deliveries', async c => {
    try {
      const grant = await authorized(c.req.raw, c.req.param('sourceId'))
      if (!grant.ok) return c.json({ error: grant.code }, grant.status)
      if (!options.queue || !options.authorizeActor) return c.json({ error: 'knowledge_delivery_unconfigured' }, 503)
      const parsed = deliveryRequestSchema.safeParse(await c.req.json().catch(() => null))
      if (!parsed.success) return c.json({ error: 'invalid_params' }, 400)
      const payload = await prepareKnowledgeDelivery(grant.registration, grant.authority.userId, parsed.data)
      const current = await authorized(c.req.raw, c.req.param('sourceId'))
      if (!current.ok || current.authority.userId !== grant.authority.userId || current.registration !== grant.registration || !await options.authorizeActor(payload.source, payload.actorId)) return c.json({ error: 'repository_sync_forbidden' }, 403)
      const job = await enqueue(payload)
      return c.json({ ...publicDelivery(job), wakeRequested: await wake() }, 202)
    } catch (error) { return c.json({ error: knownConflict(error) ? (error as Error).message : 'knowledge_delivery_unavailable' }, knownConflict(error) ? 409 : 503) }
  })
  app.get('/api/knowledge/sources/:sourceId/deliveries/:deliveryId', async c => {
    try {
      const grant = await authorized(c.req.raw, c.req.param('sourceId'))
      if (!grant.ok) return c.json({ error: grant.code }, grant.status)
      if (!options.queue) return c.json({ error: 'knowledge_delivery_unconfigured' }, 503)
      const job = await options.queue.get(grant.registration.source, c.req.param('deliveryId'))
      return job ? c.json(publicDelivery(job)) : c.json({ error: 'knowledge_delivery_not_found' }, 404)
    } catch { return c.json({ error: 'knowledge_delivery_unavailable' }, 503) }
  })
  app.post('/api/knowledge/webhooks/:tenantId/:workspaceId/:sourceId/github', async c => {
    try {
      const scope = knowledgeSourceSchema.safeParse({ tenantId: c.req.param('tenantId'), workspaceId: c.req.param('workspaceId'), sourceId: c.req.param('sourceId') })
      if (!scope.success) return c.json({ error: 'invalid_params' }, 400)
      let registration: DeliverySourceRegistration
      try { registration = deliveryRegistration(sources, scope.data) } catch { return c.json({ error: 'knowledge_webhook_unconfigured' }, 503) }
      const github = registration.github
      if (!github || !options.queue || !options.authorizeActor) return c.json({ error: 'knowledge_webhook_unconfigured' }, 503)
      const body = await c.req.text()
      if (!await validSignature(body, c.req.header('x-hub-signature-256'), await github.secret())) return c.json({ error: 'knowledge_webhook_signature_invalid' }, 401)
      if (c.req.header('x-github-event') !== 'push') return c.json({ error: 'knowledge_webhook_event_unsupported' }, 400)
      let decoded: unknown
      try { decoded = JSON.parse(body) } catch { return c.json({ error: 'invalid_params' }, 400) }
      const push = pushSchema.safeParse(decoded)
      const request = deliveryRequestSchema.safeParse({ deliveryId: c.req.header('x-github-delivery'), headSha: push.success ? push.data.after : '' })
      if (!push.success || !request.success) return c.json({ error: 'invalid_params' }, 400)
      if (push.data.repository.id !== github.repositoryId || push.data.repository.full_name !== github.repositoryFullName || push.data.ref !== github.ref) return c.json({ error: 'knowledge_webhook_binding_mismatch' }, 403)
      if (!registration.synchronizerActorIds.includes(github.actorId) || !await options.authorizeActor(registration.source, github.actorId)) return c.json({ error: 'repository_sync_forbidden' }, 403)
      const snapshot = await registration.getSnapshot(request.data.headSha)
      if (snapshot.manifest.repository !== github.repositoryFullName || !['pinned-commit', github.ref].includes(snapshot.manifest.refSelector) ||
        (snapshot.manifest.mode === 'verified_local_repository' && (github.repositoryId !== 1490594429 || github.repositoryFullName !== 'SpineInnovTech/spineworkspace-live-1'))) return c.json({ error: 'knowledge_webhook_binding_mismatch' }, 403)
      const payload = await prepareKnowledgeDelivery(registration, github.actorId, request.data, snapshot)
      if (!await options.authorizeActor(registration.source, github.actorId)) return c.json({ error: 'repository_sync_forbidden' }, 403)
      const job = await enqueue(payload)
      return c.json({ ...publicDelivery(job), wakeRequested: await wake() }, 202)
    } catch (error) { return c.json({ error: knownConflict(error) ? (error as Error).message : 'knowledge_delivery_unavailable' }, knownConflict(error) ? 409 : 503) }
  })
  return app
}
