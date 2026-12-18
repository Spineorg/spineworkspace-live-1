import { Hono } from 'hono'
import type { CurrentMembershipResolver } from '../services/current-authority'
import { getProfileToolkitProjection } from '../services/profile-toolkit'

export type ProfileToolkitRouteOptions = { membership?: CurrentMembershipResolver }

export function createProfileToolkitRoutes(options: ProfileToolkitRouteOptions = {}) {
  const routes = new Hono()

  routes.get('/:kind', async c => {
    const kind = c.req.param('kind')
    if (kind !== 'personal' && kind !== 'organization') {
      return c.json({ version: 'spine-profile-toolkit.v1', state: 'invalid_request', reason: 'profile_kind_invalid' }, 400)
    }
    const result = await getProfileToolkitProjection(c.req.raw, kind, options.membership)
    c.header('Cache-Control', 'private, no-store')
    if (result.state === 'authentication_required') return c.json(result, 401)
    if (result.state === 'forbidden') return c.json(result, 403)
    if (result.state === 'unavailable') return c.json(result, 503)
    return c.json(result)
  })

  return routes
}

export const profileToolkitRoutes = createProfileToolkitRoutes()
