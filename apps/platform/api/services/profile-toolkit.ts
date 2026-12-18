import type { OrganizationMemoryEvent, OrganizationMemoryProjection } from '../../../../contracts/organization-memory'
import type { ProfileBook, ProfileLifecycleHook, ProfileSyncProjection, ProfileToolkitKind, ProfileToolkitProjection, ProfileToolkitResult, ProfileToolkitUnavailable } from '../../../../contracts/profile-toolkit'
import { resolveCurrentAuthority, type CurrentMembershipResolver } from './current-authority'
import { getOrganizationMemoryProjection } from './organization-memory'
import { oneAuthConfiguration } from './one-auth'

type Scope = { tenantId: string; workspaceId: string; subjectId: string }

const previewScope: Scope = { tenantId: 'tenant-development', workspaceId: 'workspace-development', subjectId: 'preview-user' }

function bookForEvent(event: OrganizationMemoryEvent): ProfileBook {
  const kind = event.eventType === 'organization.seeded'
    ? 'document'
    : event.eventType === 'connector.proposed'
      ? 'decision'
      : event.eventType === 'connector.authorized'
        ? 'commitment'
        : 'evidence'
  return {
    id: `book_${event.id}`,
    kind,
    title: event.payload.name,
    body: event.payload.body ?? null,
    scope: event.payload.scope,
    state: event.payload.state,
    revision: event.revision,
    planHash: event.planHash,
    evidence: event.evidence,
    readback: event.payload.readback,
    sourceRevision: event.payload.sourceRevision ?? null,
    evidenceRefs: [...(event.payload.evidenceRefs ?? [])],
    host: event.payload.host ?? null,
    occurredAt: event.occurredAt,
  }
}

function hookForEvent(event: OrganizationMemoryEvent): ProfileLifecycleHook {
  if (event.eventType === 'organization.seeded') {
    return { id: `hook_${event.id}`, eventType: event.eventType, trigger: 'profile.initialized', state: 'observed', revision: event.revision, planHash: event.planHash, execution: 'read_only' }
  }
  if (event.eventType === 'connector.proposed') {
    return { id: `hook_${event.id}`, eventType: event.eventType, trigger: 'approval.requested', state: 'waiting_human', revision: event.revision, planHash: event.planHash, execution: 'approval_required' }
  }
  if (event.eventType === 'connector.authorized') {
    return { id: `hook_${event.id}`, eventType: event.eventType, trigger: 'sync.activated', state: 'ready_for_governed_plan', revision: event.revision, planHash: event.planHash, execution: 'governed_only' }
  }
  return { id: `hook_${event.id}`, eventType: event.eventType, trigger: 'reconciliation.observed', state: 'observed', revision: event.revision, planHash: event.planHash, execution: 'read_only' }
}

function syncForEvent(event: OrganizationMemoryEvent): ProfileSyncProjection {
  const state = event.eventType === 'connector.proposed'
    ? 'approval_required'
    : event.payload.readback === 'matched_sample'
      ? 'reconciled_sample'
      : event.payload.readback === 'matched'
        ? 'reconciled'
        : event.eventType === 'connector.authorized'
          ? 'ready_for_governed_plan'
          : 'readback_required'
  return {
    id: `sync_${event.connectionId}`,
    connectionId: event.connectionId,
    providerId: event.providerId,
    direction: 'inbound',
    state,
    revision: event.revision,
    planHash: event.planHash,
    evidence: event.evidence,
    readback: event.payload.readback,
    outbound: 'not_dispatched',
  }
}

export function buildProfileToolkitProjection(
  kind: ProfileToolkitKind,
  scope: Scope,
  projection: OrganizationMemoryProjection,
): ProfileToolkitProjection {
  // Personal books are the requesting principal's own User memory. Events
  // without an owner are excluded rather than attributed to anyone.
  const events = projection.recentEvents.filter(event => kind === 'personal'
    ? event.payload.scope === 'User' && event.payload.ownerPrincipalId === scope.subjectId
    : event.payload.scope !== 'User')
  const latestByConnection = new Map<string, OrganizationMemoryEvent>()
  for (const event of events) {
    if (event.eventType !== 'organization.seeded') latestByConnection.set(event.connectionId, event)
  }
  const books = events.map(bookForEvent).sort((a, b) => b.revision - a.revision)
  const hooks = events.map(hookForEvent).sort((a, b) => b.revision - a.revision)
  const syncs = [...latestByConnection.values()].map(syncForEvent).sort((a, b) => b.revision - a.revision)

  return {
    version: 'spine-profile-toolkit.v1',
    state: events.length ? projection.evidence : 'empty',
    scope: { kind, ...scope },
    profile: {
      displayName: kind === 'organization' ? projection.profile.organization : 'Personal memory',
      role: projection.profile.role,
      businessModel: kind === 'organization' ? projection.profile.businessModel : null,
      industry: kind === 'organization' ? projection.profile.industry : null,
    },
    revision: Math.max(0, ...events.map(event => event.revision)),
    books,
    hooks,
    syncs,
    sourceSummary: {
      books: books.length,
      pendingApprovals: syncs.filter(sync => sync.state === 'approval_required').length,
      pendingReadback: syncs.filter(sync => sync.readback === 'not_observed').length,
      synchronized: syncs.filter(sync => sync.state === 'reconciled' || sync.state === 'reconciled_sample').length,
    },
    boundaries: {
      canonicalWrite: 'not_permitted',
      privateSharedSeparation: true,
      externalMutation: 'governed_only',
      projectionWindow: 'recent_revision_window',
    },
  }
}

function previewAllowed() {
  return process.env.PROFILE_TOOLKIT_PREVIEW === '1' && process.env.NODE_ENV !== 'production' && process.env.REPLIT_DEPLOYMENT !== '1'
}

/** Scope from current membership, the same authority organization memory uses.
 * Token claims select nothing on their own. */
async function resolveProfileScope(request: Request, membership?: CurrentMembershipResolver): Promise<Scope | ProfileToolkitUnavailable> {
  if (!membership && previewAllowed() && !oneAuthConfiguration().configured) return previewScope
  const authority = await resolveCurrentAuthority(request, membership, 'work:read')
  if (!authority.ok) {
    const state = authority.status === 401 || authority.code === 'one_auth_not_configured' ? 'authentication_required' : authority.status === 403 ? 'forbidden' : 'unavailable'
    return { version: 'spine-profile-toolkit.v1', state, reason: authority.code }
  }
  return { tenantId: authority.context.tenantId, workspaceId: authority.context.workspaceId, subjectId: authority.context.actorId }
}

export async function getProfileToolkitProjection(request: Request, kind: ProfileToolkitKind, membership?: CurrentMembershipResolver): Promise<ProfileToolkitResult> {
  const scope = await resolveProfileScope(request, membership)
  if ('state' in scope) return scope

  try {
    const projection = await getOrganizationMemoryProjection(scope.tenantId, scope.workspaceId, { principalId: scope.subjectId })
    return buildProfileToolkitProjection(kind, scope, projection)
  } catch {
    return { version: 'spine-profile-toolkit.v1', state: 'unavailable', reason: 'profile_projection_unavailable' }
  }
}
