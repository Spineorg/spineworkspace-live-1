export type RuntimeProfile = 'development' | 'customer_zero' | 'external'

export type RuntimePrincipal = {
  authenticated: boolean
  profileVerified: boolean
  profile: RuntimeProfile
  tenantId?: string
  workspaceId?: string
  subjectType?: 'user' | 'organization'
  subjectId?: string
}
