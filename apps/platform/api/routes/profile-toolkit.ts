import { Hono } from 'hono'
import { getProfileToolkitProjection } from '../services/profile-toolkit'

export const profileToolkitRoutes = new Hono()

profileToolkitRoutes.get('/:kind', async c => {
  const kind = c.req.param('kind')
  if (kind !== 'personal' && kind !== 'organization') {
    return c.json({ version: 'spine-profile-toolkit.v1', state: 'invalid_request', reason: 'profile_kind_invalid' }, 400)
  }
  const result = await getProfileToolkitProjection(c.req.raw, kind)
  if (result.state === 'authentication_required') return c.json(result, 401)
  if (result.state === 'unavailable') return c.json(result, 503)
  return c.json(result)
})
