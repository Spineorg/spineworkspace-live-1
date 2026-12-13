import assert from 'node:assert/strict'
import { createHash, createPublicKey, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile, mkdir, chmod, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const image = 'mysql@sha256:32e5836cf9530d670b55a27114f647c7d6bca27efacb87b47f83b41e7362c378'
const socket = 'unix:///run/codex-docker/docker.sock'
const label = 'spine.receipt-schema.run'
const migrations = ['0001_initial.sql', '0002_seed.sql', '0003_living_memory.sql', '0004_governed_execution.sql', '0005_marketplace_onboarding.sql', '0006_billing.sql', '0007_fabric.sql', '0008_governed_execution_receipts.sql']
const hash = value => createHash('sha256').update(value).digest('hex')
if (!process.argv.includes('--run')) console.log(JSON.stringify({ state: 'not_run', command: 'node tests/governed-receipt-mysql.mjs --run', image, githubActionsProof: false, ciRunnerProof: false }))
else await run()

async function run() {
  assert.equal(process.versions.node.split('.')[0], '22', 'Node 22 is required')
  const mysql = createRequire(join(root, 'packages/database/package.json'))('mysql2/promise')
  const runId = `${Date.now().toString(36)}${randomBytes(4).toString('hex')}`
  const names = { container: `spine-receipt-mysql-${runId}`, network: `spine-receipt-net-${runId}`, volume: `spine-receipt-data-${runId}` }
  const directory = await mkdtemp(join(tmpdir(), 'spine-receipt-mysql-'))
  await chmod(directory, 0o700)
  const evidenceDirectory = resolve(root, '..', 'receipt-schema-evidence', runId)
  await mkdir(evidenceDirectory, { recursive: true })
  const rootPassword = randomBytes(24).toString('hex'), password = randomBytes(24).toString('hex'), guardToken = randomBytes(24).toString('hex')
  const database = `spine_receipt_${runId}`, user = `fixture_${runId}`
  const sanitize = value => [rootPassword, password, guardToken].reduce((text, secret) => text.split(secret).join('[redacted]'), String(value))
  const summary = { runId, startedAt: new Date().toISOString(), image, socket, resources: names, githubActionsProof: false, ciRunnerProof: false, steps: [], cleanup: [], result: 'running' }
  const bridgeNetwork = process.argv.includes('--bridge-network')
  summary.networkBoundary = { driver: 'bridge', internal: !bridgeNetwork, publishedHost: '127.0.0.1', egressRestrictedByDocker: !bridgeNetwork }
  const logs = []
  let connection, scope, failure, serverPublicKey
  const dockerEnvironment = { ...process.env }
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete dockerEnvironment[key]
  async function command(binary, args, { env = process.env, cwd = root, timeout = 180_000, allowFailure = false, name = binary, log = true } = {}) {
    const result = await new Promise((resolveCommand, reject) => {
      const child = spawn(binary, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = '', stderr = ''
      child.stdout.on('data', data => { stdout += data; if (stdout.length > 8_000_000) child.kill('SIGTERM') })
      child.stderr.on('data', data => { stderr += data; if (stderr.length > 8_000_000) child.kill('SIGTERM') })
      const timer = setTimeout(() => child.kill('SIGTERM'), timeout)
      child.once('error', error => { clearTimeout(timer); reject(error) })
      child.once('close', (code, signal) => { clearTimeout(timer); resolveCommand({ code, signal, stdout, stderr }) })
    })
    if (log) logs.push({ name, command: [binary, ...args], code: result.code, signal: result.signal, stdout: sanitize(result.stdout), stderr: sanitize(result.stderr) })
    if (result.code !== 0 && !allowFailure) throw new Error(`${name} failed (exit ${result.code ?? result.signal}): ${sanitize(result.stderr || result.stdout).slice(0, 1500)}`)
    return result
  }
  const docker = (args, options = {}) => command('docker', [`--host=${socket}`, ...args], { env: dockerEnvironment, ...options })
  const step = (name, detail) => { summary.steps.push({ name, ...detail }); console.log(JSON.stringify({ step: name, ...detail })) }
  const rows = async (sql, values = []) => (await connection.query(sql, values))[0]
  const statements = sql => sql.split(/;\s*(?:\r?\n|$)/).map(value => value.trim()).filter(Boolean)
  const sqlFile = filename => readFile(join(root, 'packages/database/migrations', filename), 'utf8')
  function childEnvironment(port) {
    const parsed = new URL(`mysql://${user}:${password}@127.0.0.1:${port}/${database}`)
    parsed.searchParams.set('serverPublicKey', JSON.stringify(serverPublicKey))
    const url = parsed.href
    const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: url, DEV_DATABASE_URL: url, RUNTIME_PROFILE: 'development', SPINE_MONOREPO_ROOT: root,
      GOVERNED_EXECUTION_PERSISTENCE: 'mysql', ORGANIZATION_MEMORY_PERSISTENCE: 'mysql', GOVERNED_EXECUTION_PREVIEW: '0', ORGANIZATION_MEMORY_PREVIEW: '0',
      RUN_MYSQL_RECEIPT_TEST: '1', MYSQL_RECEIPT_SCOPE_FILE: join(directory, 'scope.json'), MYSQL_RECEIPT_HARNESS_TOKEN: guardToken }
    for (const key of ['PROD_DATABASE_URL', 'REPLIT_DEPLOYMENT', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE', 'SPINE_GATEWAY_URL', 'RUN_DB_MIGRATE']) delete env[key]
    return env
  }
  async function listenPort() {
    const deadline = Date.now() + 30_000
    while (Date.now() < deadline) {
      const result = await docker(['port', names.container, '3306/tcp'], { name: 'mysql-loopback-port', allowFailure: true })
      if (result.code === 0) {
        const match = /^127\.0\.0\.1:(\d+)$/.exec(result.stdout.trim())
        if (!match) throw new Error('mysql_port_must_be_loopback_only')
        return Number(match[1])
      }
      if (!/no public port.*published/.test(result.stderr)) throw new Error('mysql_port_inspection_failed')
      const state = await docker(['container', 'inspect', names.container, '--format', '{{.State.Status}} {{.State.Running}} {{json .NetworkSettings.Ports}} {{json .HostConfig.PortBindings}}'], { name: 'mysql-port-publication-state' })
      if (!state.stdout.startsWith('running true')) throw new Error('mysql_container_not_running')
      await new Promise(resolveWait => setTimeout(resolveWait, 2000))
    }
    await docker(['network', 'inspect', names.network, '--format', '{{.Internal}}'], { name: 'mysql-network-internal-state' })
    throw new Error('mysql_loopback_port_not_published_after_30_seconds')
  }
  async function connect(port) {
    const deadline = Date.now() + 150_000
    let lastCode = 'not_started'
    while (Date.now() < deadline) {
      let candidate
      try {
        candidate = await mysql.createConnection({ host: '127.0.0.1', port, user, password, database, serverPublicKey, connectTimeout: 2000 })
        await candidate.query('SELECT 1'); await candidate.query("SET SESSION time_zone = '+00:00'")
        return candidate
      } catch (error) {
        lastCode = typeof error?.code === 'string' ? error.code : 'connection_failed'
        await candidate?.end().catch(() => undefined)
        await new Promise(resolveWait => setTimeout(resolveWait, 750))
      }
    }
    throw new Error(`mysql_readiness_timeout:${lastCode}`)
  }
  async function pinServerPublicKey() {
    const deadline = Date.now() + 90_000
    let lastObservation = { state: 'not_created' }
    while (Date.now() < deadline) {
      const result = await docker(['exec', names.container, 'cat', '/var/lib/mysql/public_key.pem'], { name: 'read-disposable-server-public-key', allowFailure: true, log: false })
      if (result.code === 0) {
        try {
          const key = createPublicKey(result.stdout)
          if (key.asymmetricKeyType !== 'rsa') throw new Error('unexpected_key_type')
          serverPublicKey = key.export({ type: 'spki', format: 'pem' }).toString()
          summary.serverPublicKeySha256 = hash(serverPublicKey)
          step('fixture-server-key-pinned', { sha256: summary.serverPublicKeySha256, source: 'own-labelled-container:/var/lib/mysql/public_key.pem', publicKeyRetrievalEnabled: false })
          return
        } catch { lastObservation = { state: 'incomplete_or_invalid', bytes: Buffer.byteLength(result.stdout), header: result.stdout.split('\n')[0].slice(0, 80) } }
      }
      else if (!/No such file or directory/.test(result.stderr)) throw new Error('mysql_server_public_key_inspection_failed')
      await new Promise(resolveWait => setTimeout(resolveWait, 1000))
    }
    summary.publicKeyFailure = lastObservation
    throw new Error('mysql_server_public_key_timeout')
  }
  async function migrate(name, port) {
    const result = await command(process.execPath, [join(root, 'node_modules/tsx/dist/cli.mjs'), 'packages/database/src/migrate.ts'], { env: { ...childEnvironment(port), RUN_DB_MIGRATE: '1' }, name })
    const report = JSON.parse(result.stdout.trim().split('\n').at(-1))
    assert.equal(report.migrated, true); assert.equal(report.atomicSchemaRollback, false)
    step(name, report)
  }
  async function legacySnapshot() {
    return { plans: await rows('SELECT * FROM onboarding_plans WHERE plan_hash=?', [scope.legacyPlanHash]), receipts: await rows('SELECT * FROM execution_receipts WHERE plan_hash=?', [scope.legacyPlanHash]),
      foreignKey: await rows("SELECT COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME,ORDINAL_POSITION FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='execution_receipts' AND CONSTRAINT_NAME='execution_plan_fk' ORDER BY ORDINAL_POSITION") }
  }
  async function insertPlan(planHash, tenantId = scope.tenantId, workspaceId = scope.workspaceId) {
    await connection.query('INSERT INTO governed_action_plans (plan_hash,tenant_id,workspace_id,binding_id,capability_id,operation,payload,expected_state,state,correlation_id,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?)', [planHash, tenantId, workspaceId, scope.bindingId, 'connector.binding.suspend', 'connector.binding.suspend', JSON.stringify({ accountId: 'fixture-account' }), JSON.stringify({ state: 'suspended' }), 'proposal', `corr_${runId}`, 'fixture-reviewer'])
  }
  async function insertReceipt(id, planHash, idempotencyKey, tenantId = scope.tenantId, workspaceId = scope.workspaceId) {
    await connection.query('INSERT INTO governed_execution_receipts (id,tenant_id,workspace_id,plan_hash,provider,idempotency_key,stage,evidence,provider_receipt,independent_readback,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)', [id, tenantId, workspaceId, planHash, 'fixture-provider', idempotencyKey, 'executing', 'observed', JSON.stringify({ evidence: 'development_sample', fixture: true }), JSON.stringify({ id: 'fixture-account', state: 'suspended' }), '2026-12-13 00:00:00.123', '2026-12-13 00:00:00.123'])
  }
  const sqlFailure = (work, errno) => assert.rejects(work, error => Number(error?.errno) === errno)
  try {
    const remote = await command('git', ['remote', 'get-url', 'origin'], { log: false })
    if (!/[:/]SpineInnovTech\/spineworkspace-live-1(?:\.git)?$/.test(remote.stdout.trim())) throw new Error('unexpected_source_repository')
    summary.sourceSha = (await command('git', ['rev-parse', 'HEAD'], { name: 'source-sha' })).stdout.trim()
    summary.dirtyPaths = (await command('git', ['status', '--porcelain'], { name: 'source-worktree' })).stdout.trim().split('\n').filter(Boolean)
    summary.sourceHashes = Object.fromEntries(await Promise.all([...migrations.map(file => `packages/database/migrations/${file}`), 'packages/database/migrations/0009_knowledge.sql', 'packages/database/src/migrate.ts', 'packages/database/src/governed-execution.ts', 'packages/database/src/organization-memory.ts', 'apps/platform/api/governed-receipt-mysql.test.ts', 'tests/governed-receipt-mysql.mjs'].map(async file => [file, hash(await readFile(join(root, file)))])))
    summary.imageMetadata = (await docker(['image', 'inspect', image, '--format', '{{.Id}} {{.Os}}/{{.Architecture}}'], { name: 'pinned-image' })).stdout.trim()
    await writeFile(join(directory, 'mysql.env'), `MYSQL_ROOT_PASSWORD=${rootPassword}\nMYSQL_DATABASE=${database}\nMYSQL_USER=${user}\nMYSQL_PASSWORD=${password}\n`, { mode: 0o600 })
    await docker(['network', 'create', '--driver', 'bridge', ...(!bridgeNetwork ? ['--internal'] : []), '--label', `${label}=${runId}`, names.network], { name: 'create-task-network' })
    await docker(['volume', 'create', '--label', `${label}=${runId}`, names.volume], { name: 'create-disposable-volume' })
    summary.containerId = (await docker(['run', '--detach', '--pull=never', '--name', names.container, '--label', `${label}=${runId}`, '--network', names.network, '--publish', '127.0.0.1::3306', '--env-file', join(directory, 'mysql.env'), '--mount', `type=volume,source=${names.volume},target=/var/lib/mysql`, image], { name: 'start-disposable-mysql' })).stdout.trim()
    let port = await listenPort()
    await pinServerPublicKey()
    scope = { version: 1, runId, database, host: '127.0.0.1', port, user, serverPublicKeySha256: summary.serverPublicKeySha256, tenantId: `tenant-${runId}`, workspaceId: `workspace-${runId}`, otherTenantId: `tenant-other-${runId}`, otherWorkspaceId: `workspace-other-${runId}`, bindingId: `binding-${runId}`, legacyPlanHash: `sha256:${hash(`${runId}:legacy`)}`, legacyReceiptId: `legacy-${runId}`, guardToken }
    await writeFile(join(directory, 'scope.json'), JSON.stringify(scope), { mode: 0o600 })
    connection = await connect(port)
    const server = (await rows('SELECT VERSION() AS version,@@version_comment AS versionComment,@@server_uuid AS serverUuid,@@default_storage_engine AS storageEngine,@@sql_mode AS sqlMode'))[0]
    assert.match(server.version, /^8\.4\./); assert.match(server.versionComment, /MySQL/); assert.doesNotMatch(server.version, /MariaDB/i); assert.equal(server.storageEngine, 'InnoDB')
    summary.server = server
    step('real-mysql-ready', { version: server.version, versionComment: server.versionComment, storageEngine: server.storageEngine, host: '127.0.0.1', port })
    for (const filename of migrations.slice(0, -1)) for (const statement of statements(await sqlFile(filename))) await connection.query(statement)
    for (const [tenantId, workspaceId] of [[scope.tenantId, scope.workspaceId], [scope.otherTenantId, scope.otherWorkspaceId]]) {
      await connection.query('INSERT INTO tenants (id,slug,name,profile,environment) VALUES (?,?,?,?,?)', [tenantId, tenantId, 'Synthetic receipt fixture', 'development', 'test'])
      await connection.query('INSERT INTO workspaces (id,tenant_id,slug,name,environment) VALUES (?,?,?,?,?)', [workspaceId, tenantId, workspaceId, 'Synthetic receipt fixture', 'test'])
    }
    await connection.query('INSERT INTO onboarding_plans (plan_hash,tenant_id,workspace_id,requested_profile,state,plan) VALUES (?,?,?,?,?,?)', [scope.legacyPlanHash, scope.tenantId, scope.workspaceId, 'development', 'plan_frozen', JSON.stringify({ fixture: true })])
    await connection.query('INSERT INTO execution_receipts (id,plan_hash,provider,idempotency_key,stage,provider_receipt) VALUES (?,?,?,?,?,?)', [scope.legacyReceiptId, scope.legacyPlanHash, 'legacy-fixture', `legacy-${runId}`, 'reconciled', JSON.stringify({ evidence: 'observed', fixture: true })])
    const legacyBefore = await legacySnapshot()
    assert.equal(legacyBefore.foreignKey[0].REFERENCED_TABLE_NAME, 'onboarding_plans')
    const migration8 = statements(await sqlFile(migrations.at(-1)))
    const childTable = migration8.findIndex(statement => statement.includes('CREATE TABLE IF NOT EXISTS governed_execution_receipts'))
    assert(childTable > 0, 'partial DDL boundary must be explicit')
    await connection.beginTransaction()
    try {
      for (const statement of migration8.slice(0, childTable)) await connection.query(statement)
      await connection.query("SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='fixture_partial_ddl_stop'")
      assert.fail('fixture DDL interruption must fail')
    } catch (error) { assert.equal(Number(error.errno), 1644); await connection.rollback() }
    assert.equal((await rows("SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='governed_action_plans' AND INDEX_NAME='governed_plan_scope_hash_unique'"))[0].n, 3)
    assert.equal((await rows("SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.TABLES WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='governed_execution_receipts'"))[0].n, 0)
    step('partial-ddl-observed', { injectedFailure: true, parentIndexSurvivedRollback: true, childTableAbsent: true, atomicSchemaRollback: false })
    await migrate('full-migrator-apply-current-schema', port)
    await migrate('full-migrator-reapply-current-schema', port)
    assert.deepEqual(await legacySnapshot(), legacyBefore)
    const hashCollations = await rows("SELECT TABLE_NAME,COLLATION_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME IN ('execution_receipts','governed_action_plans','governed_execution_receipts') AND COLUMN_NAME='plan_hash' ORDER BY TABLE_NAME")
    step('legacy-onboarding-preserved', { receiptCount: legacyBefore.receipts.length, oldForeignKey: 'execution_plan_fk -> onboarding_plans.plan_hash', rowsAndForeignKeyUnchanged: true, hashCollations })
    const foreignKey = await rows("SELECT COLUMN_NAME,REFERENCED_TABLE_NAME,REFERENCED_COLUMN_NAME FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='governed_execution_receipts' AND CONSTRAINT_NAME='governed_receipt_plan_fk' ORDER BY ORDINAL_POSITION")
    assert.deepEqual(foreignKey.map(row => [row.COLUMN_NAME, row.REFERENCED_TABLE_NAME, row.REFERENCED_COLUMN_NAME]), ['tenant_id', 'workspace_id', 'plan_hash'].map(column => [column, 'governed_action_plans', column]))
    const columns = await rows("SELECT COLUMN_NAME,COLUMN_DEFAULT,DATETIME_PRECISION FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='governed_execution_receipts' AND COLUMN_NAME IN ('evidence','created_at','updated_at') ORDER BY COLUMN_NAME")
    assert.equal(columns.find(row => row.COLUMN_NAME === 'evidence').COLUMN_DEFAULT, 'development_sample')
    assert.equal(columns.find(row => row.COLUMN_NAME === 'created_at').DATETIME_PRECISION, 3)
    assert.equal(columns.find(row => row.COLUMN_NAME === 'updated_at').DATETIME_PRECISION, 3)
    const planA = `sha256:${hash(`${runId}:a`)}`, planB = `sha256:${hash(`${runId}:b`)}`, planOther = `sha256:${hash(`${runId}:other`)}`
    await insertPlan(planA); await insertPlan(planB); await insertPlan(planOther, scope.otherTenantId, scope.otherWorkspaceId)
    await sqlFailure(() => insertReceipt(`orphan-${runId}`, 'missing-plan', 'orphan'), 1452)
    await sqlFailure(() => insertReceipt(`wrong-scope-${runId}`, planA, 'wrong-scope', scope.otherTenantId, scope.otherWorkspaceId), 1452)
    await insertReceipt(`receipt-a-${runId}`, planA, 'same-fixture-idempotency')
    await sqlFailure(() => insertReceipt(`duplicate-plan-${runId}`, planA, 'different-idempotency'), 1062)
    await sqlFailure(() => insertReceipt(`duplicate-key-${runId}`, planB, 'same-fixture-idempotency'), 1062)
    await insertReceipt(`receipt-other-${runId}`, planOther, 'same-fixture-idempotency', scope.otherTenantId, scope.otherWorkspaceId)
    await sqlFailure(() => connection.query('DELETE FROM governed_action_plans WHERE plan_hash=?', [planA]), 1451)
    await sqlFailure(() => connection.query('UPDATE governed_action_plans SET workspace_id=? WHERE plan_hash=?', ['not-the-scope', planA]), 1451)
    const persisted = (await rows("SELECT evidence,JSON_UNQUOTE(JSON_EXTRACT(provider_receipt,'$.evidence')) AS providerEvidence,DATE_FORMAT(created_at,'%f') AS micros FROM governed_execution_receipts WHERE id=?", [`receipt-a-${runId}`]))[0]
    assert.equal(persisted.evidence, 'observed'); assert.equal(persisted.providerEvidence, 'development_sample'); assert.equal(persisted.micros, '123000')
    step('scoped-receipt-constraints', { orphanAndWrongScopeRejected: true, scopedPlanAndIdempotencyUnique: true, distinctScopeIdempotencyAllowed: true, parentUpdateDeleteRestricted: true, nativeEvidenceIndependent: true, timestampPrecision: 3 })
    const rollbackHash = `sha256:${hash(`${runId}:rollback`)}`
    await connection.beginTransaction(); await insertPlan(rollbackHash); await insertReceipt(`rollback-${runId}`, rollbackHash, `rollback-${runId}`); await connection.rollback()
    assert.equal((await rows('SELECT COUNT(*) AS n FROM governed_action_plans WHERE plan_hash=?', [rollbackHash]))[0].n, 0)
    assert.equal((await rows('SELECT COUNT(*) AS n FROM governed_execution_receipts WHERE plan_hash=?', [rollbackHash]))[0].n, 0)
    step('innodb-transaction-rollback', { planAndReceiptRolledBack: true })

    const reporterPath = join(directory, 'vitest.json')
    let testResult
    try {
      testResult = await command(process.execPath, [join(root, 'apps/platform/node_modules/vitest/vitest.mjs'), 'run', 'api/governed-receipt-mysql.test.ts', '--maxWorkers=1', '--reporter=json', `--outputFile=${reporterPath}`], { cwd: join(root, 'apps/platform'), env: childEnvironment(port), name: 'real-mysql-hono-store-tests', allowFailure: true })
    } finally {
      const report = await readFile(reporterPath, 'utf8').catch(() => null)
      if (report) await writeFile(join(evidenceDirectory, 'api-tests.json'), sanitize(report))
    }
    if (testResult.code !== 0) summary.apiFailureState = {
      plans: await rows('SELECT plan_hash,state FROM governed_action_plans ORDER BY plan_hash'),
      receipts: await rows('SELECT plan_hash,stage,evidence FROM governed_execution_receipts ORDER BY plan_hash'),
      bindings: await rows('SELECT id,lifecycle_stage,readback_state FROM tenant_connector_bindings ORDER BY id'),
      memory: await rows('SELECT id,revision,occurred_at FROM organization_memory_events ORDER BY revision'),
    }
    assert.equal(testResult.code, 0, 'gated real-MySQL API tests failed; see redacted evidence')
    const report = JSON.parse(await readFile(reporterPath, 'utf8'))
    assert(report.numPassedTests > 0); assert.equal(report.numFailedTests, 0); assert.equal(report.numPendingTests, 0)
    step('real-mysql-hono-store-tests', { passed: report.numPassedTests, failed: report.numFailedTests, skipped: report.numPendingTests })

    // Bounded rollback observation only: the previous adapter cannot read the new
    // table, and its guarded claim cannot reset/re-dispatch a retained executing plan.
    const baselineSha = 'f4f48493b179124ff86b85f1e51e5980b08da34c'
    const oldSource = (await command('git', ['show', `${baselineSha}:packages/database/src/governed-execution.ts`], { name: 'baseline-adapter-source', log: false })).stdout
    const esbuild = createRequire(join(root, 'apps/platform/package.json'))('esbuild')
    const oldBundle = join(directory, 'baseline-store.mjs')
    await esbuild.build({ stdin: { contents: oldSource, resolveDir: join(root, 'packages/database/src'), sourcefile: 'baseline-governed-execution.ts', loader: 'ts' }, bundle: true, platform: 'node', format: 'esm', outfile: oldBundle, logLevel: 'silent', banner: { js: "import { createRequire as baselineRequire } from 'node:module';const require=baselineRequire(import.meta.url);" } })
    const baseline = await import(pathToFileURL(oldBundle).href)
    const baselinePool = mysql.createPool({ host: '127.0.0.1', port, user, password, database, serverPublicKey, connectionLimit: 2 })
    try {
      const candidates = await rows("SELECT p.plan_hash FROM governed_action_plans p JOIN governed_execution_receipts r ON r.plan_hash=p.plan_hash AND r.tenant_id=p.tenant_id AND r.workspace_id=p.workspace_id WHERE p.tenant_id=? AND p.workspace_id=? AND p.state='executing' AND r.stage='reconciled' AND NOT EXISTS (SELECT 1 FROM execution_receipts legacy WHERE BINARY legacy.plan_hash=BINARY p.plan_hash) LIMIT 1", [scope.tenantId, scope.workspaceId])
      assert.equal(candidates.length, 1, 'API proof must leave a new reconciled receipt with its dispatch claim')
      const oldStore = new baseline.MysqlExecutionStore(baselinePool)
      assert.equal(await oldStore.getReceipt(candidates[0].plan_hash), null)
      await oldStore.markApproved(candidates[0].plan_hash, 'baseline-fixture', 'No dispatch reset permitted')
      assert.equal(await oldStore.claimExecution({ tenantId: scope.tenantId, workspaceId: scope.workspaceId }, candidates[0].plan_hash), false)
      assert.equal((await rows('SELECT state FROM governed_action_plans WHERE plan_hash=?', [candidates[0].plan_hash]))[0].state, 'executing')
      step('baseline-adapter-rollback-boundary', { baselineSha, newReceiptInvisibleToOldReader: true, retainedClaimCannotBeReset: true, mixedBinaryCompatibilityClaimed: false })
    } finally { await baselinePool.end() }

    const snapshot = async () => ({ legacy: await legacySnapshot(), plans: await rows('SELECT * FROM governed_action_plans ORDER BY plan_hash'), receipts: await rows('SELECT * FROM governed_execution_receipts ORDER BY id'), journal: await rows('SELECT * FROM sync_journal_events ORDER BY id'), memory: await rows('SELECT * FROM organization_memory_events ORDER BY id') })
    const beforeRestart = await snapshot()
    await connection.end(); connection = undefined
    await docker(['restart', '--time', '30', names.container], { timeout: 90_000, name: 'restart-only-disposable-mysql' })
    port = await listenPort(); connection = await connect(port)
    assert.deepEqual(await snapshot(), beforeRestart)
    assert.equal((await rows('SELECT @@server_uuid AS serverUuid'))[0].serverUuid, server.serverUuid)
    step('mysql-server-restart', { sameServerUuid: true, persistedStateHash: hash(JSON.stringify(beforeRestart)), governedReceipts: beforeRestart.receipts.length, journalEvents: beforeRestart.journal.length, memoryEvents: beforeRestart.memory.length, rowsUnchanged: true })
    summary.result = 'verified'
  } catch (error) {
    failure = error; summary.result = 'failed'; summary.failure = sanitize(error?.stack ?? error)
    console.error(sanitize(error?.message ?? error))
    const owned = await docker(['container', 'inspect', names.container, '--format', `{{index .Config.Labels "${label}"}}`], { allowFailure: true, name: 'failure-container-ownership' }).catch(() => null)
    if (owned?.code === 0 && owned.stdout.trim() === runId) await docker(['logs', '--tail', '120', names.container], { allowFailure: true, name: 'failure-mysql-log' }).catch(() => undefined)
  } finally {
    await connection?.end().catch(() => undefined)
    for (const [kind, name, labelPath, removeArgs] of [
      ['container', names.container, '.Config.Labels', ['container', 'rm', '--force', names.container]],
      ['network', names.network, '.Labels', ['network', 'rm', names.network]],
      ['volume', names.volume, '.Labels', ['volume', 'rm', names.volume]],
    ]) {
      try {
        const absent = result => result.code !== 0 && (new RegExp(`No such ${kind}:`, 'i').test(result.stderr) || (kind === 'network' && /network .* not found/i.test(result.stderr)) || (kind === 'volume' && /no such volume/i.test(result.stderr)))
        const inspected = await docker([kind, 'inspect', name, '--format', `{{index ${labelPath} "${label}"}}`], { allowFailure: true, name: `cleanup-inspect-${kind}` })
        if (inspected.code === 0) {
          if (inspected.stdout.trim() !== runId) throw new Error(`cleanup_label_mismatch:${kind}`)
          await docker(removeArgs, { name: `cleanup-remove-${kind}` })
        } else if (!absent(inspected)) throw new Error(`cleanup_inspection_failed:${kind}`)
        const remaining = await docker([kind, 'inspect', name, '--format', '{{.Name}}'], { allowFailure: true, name: `cleanup-verify-${kind}` })
        if (!absent(remaining)) throw new Error(`cleanup_absence_not_verified:${kind}`)
        summary.cleanup.push({ kind, name, absent: true })
      } catch (error) {
        summary.cleanup.push({ kind, name, absent: false, error: sanitize(error?.message ?? error) })
        failure ??= error; summary.result = 'failed'
      }
    }
    await rm(directory, { recursive: true, force: true })
    summary.cleanup.push({ temporaryCredentialsRemoved: true }); summary.finishedAt = new Date().toISOString()
    await writeFile(join(evidenceDirectory, 'commands.json'), sanitize(JSON.stringify(logs, null, 2)))
    await writeFile(join(evidenceDirectory, 'summary.json'), sanitize(JSON.stringify(summary, null, 2)))
    console.log(JSON.stringify({ result: summary.result, evidenceDirectory, cleanupComplete: summary.cleanup.every(item => item.absent !== false), githubActionsProof: false, ciRunnerProof: false }))
  }
  if (failure) process.exitCode = 1
}
