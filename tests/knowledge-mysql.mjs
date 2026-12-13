import assert from 'node:assert/strict'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pinnedMysqlImage, repositoryRoot, runDisposableMysqlProof, sha256 } from './helpers/disposable-mysql.mjs'

if (!process.argv.includes('--run')) {
  console.log(JSON.stringify({ state: 'not_run', command: 'node tests/knowledge-mysql.mjs --run', image: pinnedMysqlImage,
    githubActionsProof: false, liveIdentityVerified: false, liveProviderVerified: false }))
} else {
  const migrations = (await readdir(join(repositoryRoot, 'packages/database/migrations'))).filter(name => /^\d{4}_[a-z_]+\.sql$/.test(name) && !name.endsWith('_pg.sql')).sort()
  await runDisposableMysqlProof({
    sourceFiles: [
      ...migrations.map(name => `packages/database/migrations/${name}`),
      'packages/database/src/migrate.ts', 'packages/database/src/knowledge.ts',
      'packages/database/src/knowledge-delivery.ts', 'services/knowledge/src/sync/delivery.ts',
      'apps/platform/api/boot.ts', 'apps/platform/api/services/knowledge-runtime.ts',
      'apps/platform/api/services/current-authority.ts', 'apps/platform/api/services/execution-authority.ts',
      'apps/platform/api/services/knowledge-authority.ts', 'apps/platform/api/routes/knowledge-delivery.ts',
      'apps/platform/api/services/governed-execution.ts', 'apps/platform/src/workbench/WorkbenchApp.tsx',
      'services/mcp-connector/test/knowledge-mysql.test.ts',
      'services/mcp-connector/test/helpers/workbench-execution-browser.ts',
      'tests/knowledge-mysql.mjs', 'tests/helpers/disposable-mysql.mjs', 'tests/helpers/knowledge-mysql-scope.mjs',
    ],
    async exercise(context) {
      const { manifest, rows, command, childEnvironment, migrate, restart, step, summary, evidenceDirectory } = context
      await migrate('full-migrator-apply')
      await migrate('full-migrator-reapply')
      for (const [tenantId, workspaceId] of [[manifest.tenantId, manifest.workspaceId], [manifest.otherTenantId, manifest.otherWorkspaceId]]) {
        await rows('INSERT INTO tenants (id,slug,name,profile,environment) VALUES (?,?,?,?,?)', [tenantId, tenantId, 'Synthetic knowledge fixture', 'development', 'test'])
        await rows('INSERT INTO workspaces (id,tenant_id,slug,name,environment) VALUES (?,?,?,?,?)', [workspaceId, tenantId, workspaceId, 'Synthetic knowledge fixture', 'test'])
      }
      const tableRows = await rows("SELECT TABLE_NAME,ENGINE,TABLE_COLLATION FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME LIKE 'knowledge\\_%' ORDER BY TABLE_NAME")
      assert(tableRows.length >= 4, 'knowledge migration must create its durable tables')
      for (const table of tableRows) assert.equal(table.ENGINE, 'InnoDB')
      summary.knowledgeTables = tableRows
      step('knowledge-schema-present', { tables: tableRows })
      async function runTests(phase) {
        const result = await command(process.execPath, [join(repositoryRoot, 'node_modules/tsx/dist/cli.mjs'), '--test', '--test-reporter=tap', 'test/knowledge-mysql.test.ts'], {
          cwd: join(repositoryRoot, 'services/mcp-connector'), env: childEnvironment({ MYSQL_KNOWLEDGE_TEST_PHASE: phase }),
          name: `native-knowledge-${phase}`, timeout: 180_000, allowFailure: true,
        })
        await writeFile(join(evidenceDirectory, `${phase}.tap`), context.sanitize(`${result.stdout}\n${result.stderr}`))
        assert.equal(result.code, 0, `native knowledge ${phase} failed; see redacted TAP evidence`)
        const count = name => Number(new RegExp(`^# ${name} (\\d+)$`, 'm').exec(result.stdout)?.[1] ?? -1)
        assert(count('pass') > 0); assert.equal(count('fail'), 0); assert.equal(count('skipped'), 0)
        step(`native-knowledge-${phase}`, { passed: count('pass'), failed: count('fail'), skipped: count('skipped') })
      }
      await runTests('before-restart')
      const tables = tableRows.map(row => row.TABLE_NAME)
      const snapshot = async () => Object.fromEntries(await Promise.all(tables.map(async table => {
        assert(/^knowledge_[a-z_]+$/.test(table))
        const records = await rows(`SELECT * FROM \`${table}\``)
        return [table, records.sort((left, right) => JSON.stringify(left).localeCompare(JSON.stringify(right)))]
      })))
      const before = await snapshot()
      await restart()
      assert.deepEqual(await snapshot(), before)
      step('knowledge-state-survived-restart', { tables: tables.length, stateSha256: sha256(JSON.stringify(before)) })
      await runTests('after-restart')
      await writeFile(join(evidenceDirectory, 'source-fixtures.json'), context.sanitize(await readFile(join(context.directory, 'proof-state.json'), 'utf8')))
      summary.finalTableCounts = Object.fromEntries(await Promise.all(tables.map(async table => [table, (await rows(`SELECT COUNT(*) AS n FROM \`${table}\``))[0].n])))
      step('knowledge-final-table-counts', summary.finalTableCounts)
    },
  })
}
