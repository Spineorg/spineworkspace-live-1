import type { DatabaseSync } from 'node:sqlite'
import type { MembershipQuery } from '../../src/workspace-membership'
export type MembershipFixtureRow = { membershipId: string; tenantId: string; workspaceId: string; principalId: string; email: string; role: string; businessRole?: string | null; status: string; policyVersion: string }
export function openMembershipSqlFixture(filename?: string, options?: { beforeQuery?: (sql: string, params: readonly unknown[]) => Promise<void> }): { db: DatabaseSync; commands: { sql: string; params: unknown[] }[]; query: MembershipQuery; insertMembership(row: MembershipFixtureRow): void; setStatus(membershipId: string, status: string): void; close(): void }
