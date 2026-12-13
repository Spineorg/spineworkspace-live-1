import { SOURCE_REVIEW_ROLES } from '../../../../services/knowledge/src/authority-contract'
import type { KnowledgeReadOptions } from '../routes/knowledge-read'
import { resolveCurrentAuthority, type CurrentMembershipResolver } from './current-authority'

const readRoles = new Set<string>([...SOURCE_REVIEW_ROLES, 'viewer', 'reader', 'read-only'])

/** One verified identity and current membership boundary for the shared read
 * route and registered source operations. No JWT role grants membership. */
export function createPlatformKnowledgeAuthority(membership?: CurrentMembershipResolver): NonNullable<KnowledgeReadOptions['resolveAuthority']> {
  return async request => {
    const current = await resolveCurrentAuthority(request, membership)
    if (!current.ok) return current
    const { scope, scp } = current.identity.claims
    const scopes = typeof scope === 'string' ? scope.split(/\s+/) : Array.isArray(scp) ? scp.filter((value): value is string => typeof value === 'string') : typeof scp === 'string' ? scp.split(/\s+/) : []
    if (!scopes.includes('mcp.read')) return { ok: false, status: 403, code: 'insufficient_scope' }
    const role = current.actor.role.toLowerCase().trim()
    if (!readRoles.has(role)) return { ok: false, status: 403, code: 'knowledge_membership_denied' }
    return { ok: true, authority: { tenantId: current.actor.tenantId, workspaceId: current.context.workspaceId!, userId: current.actor.principalId, role } }
  }
}
