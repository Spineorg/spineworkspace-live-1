import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

// Applies the actual PostgreSQL membership migration to an isolated SQLite
// database and runs the store's PostgreSQL-placeholder SQL against it. Column
// types, defaults and index methods are translated. This proves the store's
// queries and the migration's constraints locally; it is not PostgreSQL engine
// evidence and not a Neon migration run.
export function openMembershipSqlFixture(filename = ':memory:', { beforeQuery = async () => {} } = {}) {
  const db = new DatabaseSync(filename)
  const migration = readFileSync(new URL('../../migrations/replit/0005_workspace_memberships.sql', import.meta.url), 'utf8')
  for (const statement of migration.split('--> statement-breakpoint').map(item => item.trim()).filter(Boolean)) {
    db.exec(statement
      .replace(/timestamp(?: \(\d+\))? with time zone/gi, 'TEXT')
      .replace(/DEFAULT now\(\)/gi, 'DEFAULT CURRENT_TIMESTAMP')
      .replace(/ USING btree/gi, ''))
  }
  const commands = []
  async function query(sql, params = []) {
    await beforeQuery(sql, params)
    commands.push({ sql, params: [...params] })
    const statement = db.prepare(sql.replace(/\$(\d+)/g, '?$1'))
    if (/^\s*select\b/i.test(sql)) return statement.all(...params)
    statement.run(...params)
    return []
  }
  function insertMembership(row) {
    db.prepare(`INSERT INTO workspace_memberships
      (id, tenant_id, workspace_id, principal_id, email, role, business_role, status, policy_version)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(row.membershipId, row.tenantId, row.workspaceId, row.principalId, row.email,
      row.role, row.businessRole ?? null, row.status, row.policyVersion)
  }
  function setStatus(membershipId, status) {
    db.prepare('UPDATE workspace_memberships SET status = ? WHERE id = ?').run(status, membershipId)
  }
  return { db, commands, query, insertMembership, setStatus, close: () => db.close() }
}
