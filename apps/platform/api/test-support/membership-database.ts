import { openMembershipSqlFixture, type MembershipFixtureRow } from '../../../../packages/database/test/fixtures/membership-sql-fixture.mjs'
import { createSqlWorkspaceMembershipStore } from '../../../../packages/database/src/workspace-membership'
import { createCurrentMembershipResolver } from '../services/current-membership'

export const fixturePolicyVersion = 'membership-policy-fixture.v1'

/** Synthetic membership row for isolated tests; never a live membership. */
export function membershipRow(input: { membershipId: string; tenantId: string; workspaceId: string; principalId: string; role: string; status?: string; businessRole?: string | null }): MembershipFixtureRow {
  return { email: `${input.principalId}@example.invalid`, status: 'active', businessRole: null, policyVersion: fixturePolicyVersion, ...input }
}

/**
 * The real database-backed resolver over the real membership migration,
 * applied to an isolated SQLite database. Not PostgreSQL engine evidence.
 */
export function openMembershipDatabase(rows: MembershipFixtureRow[] = [], options: Parameters<typeof openMembershipSqlFixture>[1] = {}) {
  const fixture = openMembershipSqlFixture(':memory:', options)
  for (const row of rows) fixture.insertMembership(row)
  const store = createSqlWorkspaceMembershipStore(fixture.query)
  return { ...fixture, store, membership: createCurrentMembershipResolver(store) }
}
