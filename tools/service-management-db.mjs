// Checks, and with --apply creates, the Service Management control-plane tables in the Neon database whose
// connection string is kept in Infisical. The URL is read through packages/secrets and never printed; only its
// host is. Run with NODE_USE_ENV_PROXY=1 where HTTPS goes through a proxy.
//
//   node tools/service-management-db.mjs            # read-only check
//   node tools/service-management-db.mjs --apply    # idempotent migration, then check again
//
// Environment: INFISICAL_TOKEN, INFISICAL_PROJECT_ID, INFISICAL_ENVIRONMENT (default prod),
// SERVICE_MANAGEMENT_DATABASE_SECRET (default NEON_CZ_TEST_DATABASE_URL).
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const controlPlaneTables = ['tenant_connector_bindings', 'governed_action_plans', 'execution_receipts', 'sync_journal_events', 'agent_runs']
export const migrationPath = fileURLToPath(new URL('../packages/service-management/migrations/0001_control_plane.sql', import.meta.url))

/** Same splitting rule as packages/service-management/src/stores/postgres.ts. */
export function statements(source) {
  return source.split('--> statement-breakpoint').map(statement => statement.trim()).filter(statement => statement.replace(/^--.*$/gm, '').trim().length > 0)
}

/** `query(text, params)` returns rows. Reports each control-plane table as present or missing. */
export async function checkTables(query) {
  const rows = await query(`select t as table_name, to_regclass('public.' || t) is not null as present from unnest($1::text[]) as t`, [`{${controlPlaneTables.join(',')}}`])
  return Object.fromEntries(rows.map(row => [row.table_name, row.present === true || row.present === 't' ? 'present' : 'missing']))
}

export async function applyMigration(query, source = readFileSync(migrationPath, 'utf8')) {
  const list = statements(source)
  for (const statement of list) await query(statement, [])
  return list.length
}

/** Neon's HTTPS SQL endpoint: one statement per request, so no raw Postgres connection is needed. */
export function neonQuery(connectionString, fetchImpl = fetch) {
  const host = new URL(connectionString).hostname
  return async (text, params) => {
    const response = await fetchImpl(`https://${host}/sql`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'neon-connection-string': connectionString, 'neon-raw-text-output': 'true', 'neon-array-mode': 'false' },
      body: JSON.stringify({ query: text, params }),
    })
    const body = await response.text()
    if (!response.ok) throw new Error(`Neon rejected the statement (HTTP ${response.status}): ${body.slice(0, 300).replace(/postgres(ql)?:\/\/\S+/g, '<redacted>')}`)
    return JSON.parse(body).rows ?? []
  }
}

async function main() {
  const { resolveSecretRefs } = await import('../packages/secrets/dist/index.js')
  const name = process.env.SERVICE_MANAGEMENT_DATABASE_SECRET || 'NEON_CZ_TEST_DATABASE_URL'
  const access = {
    token: process.env.INFISICAL_TOKEN,
    projectId: process.env.INFISICAL_PROJECT_ID || '6b21acb7-79c9-48bf-82e7-bf1a4dc9c031',
    environment: process.env.INFISICAL_ENVIRONMENT || 'prod',
  }
  const resolution = await resolveSecretRefs(access, [name], new Set([name]))
  const connectionString = resolution.values[name]
  if (!connectionString) throw new Error(`${name} could not be read from Infisical (${access.environment}). Check INFISICAL_TOKEN and INFISICAL_PROJECT_ID.`)
  const query = neonQuery(connectionString)
  const host = new URL(connectionString).hostname
  const apply = process.argv.includes('--apply')
  const before = await checkTables(query)
  const report = { database: host, secret: name, before }
  if (apply) {
    report.statements = await applyMigration(query)
    report.after = await checkTables(query)
  }
  console.log(JSON.stringify(report, null, 2))
  const final = report.after ?? before
  if (apply && Object.values(final).some(state => state !== 'present')) process.exitCode = 1
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch(error => { console.error(error.message); process.exitCode = 1 })
}
