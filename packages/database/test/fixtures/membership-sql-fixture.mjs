import { DatabaseSync } from 'node:sqlite'
import { readFileSync } from 'node:fs'

// Applies the actual PostgreSQL organization memory, membership and onboarding
// plan migrations to an isolated SQLite database and runs PostgreSQL-placeholder
// SQL against it. Column types, defaults, casts and index methods are
// translated. This proves the stores' statements and the migrations'
// constraints locally; it is not PostgreSQL engine evidence (no READ COMMITTED
// concurrency) and not a Neon migration run.
const migrations = ['0000_ambitious_jack_power.sql', '0005_workspace_memberships.sql', '0006_onboarding_plans.sql']

export function openMembershipSqlFixture(filename = ':memory:', { beforeQuery = async () => {} } = {}) {
  const db = new DatabaseSync(filename)
  for (const name of migrations) {
    const migration = readFileSync(new URL(`../../migrations/replit/${name}`, import.meta.url), 'utf8')
    for (const statement of migration.split('--> statement-breakpoint').map(item => item.trim()).filter(Boolean)) {
      db.exec(statement
        .replace(/timestamp(?: \(\d+\))? with time zone/gi, 'TEXT')
        .replace(/\bjsonb\b/gi, 'TEXT')
        .replace(/DEFAULT now\(\)/gi, 'DEFAULT CURRENT_TIMESTAMP')
        .replace(/ USING btree/gi, ''))
    }
  }
  const commands = []
  async function query(sql, params = []) {
    await beforeQuery(sql, params)
    commands.push({ sql, params: [...params] })
    const statement = db.prepare(sql.replace(/::(?:text|jsonb)\b/gi, '').replace(/\$(\d+)/g, '?$1'))
    if (/^\s*select\b/i.test(sql) || /\breturning\b/i.test(sql)) return statement.all(...params)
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
