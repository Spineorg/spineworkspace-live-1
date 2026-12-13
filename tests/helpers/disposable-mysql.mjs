import assert from 'node:assert/strict'
import { createHash, createPublicKey, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdtemp, readFile, writeFile, mkdir, chmod, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'

export const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
export const pinnedMysqlImage = 'mysql@sha256:32e5836cf9530d670b55a27114f647c7d6bca27efacb87b47f83b41e7362c378'
const socket = 'unix:///run/codex-docker/docker.sock'
const label = 'spine.knowledge-mysql.run'
export const sha256 = value => createHash('sha256').update(value).digest('hex')
const wait = milliseconds => new Promise(resolveWait => setTimeout(resolveWait, milliseconds))

/** Explicit caller opt-in only. Owns a new server and credentials, never an existing database. */
export async function runDisposableMysqlProof({ sourceFiles, exercise }) {
  assert.equal(process.versions.node.split('.')[0], '22', 'Node 22 is required')
  const mysql = createRequire(join(repositoryRoot, 'packages/database/package.json'))('mysql2/promise')
  const runId = `${Date.now().toString(36)}${randomBytes(4).toString('hex')}`
  const names = { container: `spine-knowledge-mysql-${runId}`, network: `spine-knowledge-net-${runId}`, volume: `spine-knowledge-data-${runId}` }
  const directory = await mkdtemp(join(tmpdir(), 'spine-knowledge-mysql-'))
  await chmod(directory, 0o700)
  const evidenceDirectory = resolve(repositoryRoot, '..', 'knowledge-schema-evidence', runId)
  await mkdir(evidenceDirectory, { recursive: true })
  const rootPassword = randomBytes(24).toString('hex'), password = randomBytes(24).toString('hex'), guardToken = randomBytes(24).toString('hex')
  const database = `spine_knowledge_${runId}`, user = `fixture_${runId}`
  const sanitize = value => [rootPassword, password, guardToken].reduce((text, secret) => text.split(secret).join('[redacted]'), String(value))
  const summary = { runId, startedAt: new Date().toISOString(), image: pinnedMysqlImage, socket, resources: names,
    githubActionsProof: false, liveIdentityVerified: false, liveProviderVerified: false,
    networkBoundary: { driver: 'bridge', internal: false, publishedHost: '127.0.0.1', egressRestrictedByDocker: false },
    steps: [], cleanup: [], result: 'running' }
  const logs = []
  let connection, manifest, serverPublicKey, failure, port
  const dockerEnvironment = { ...process.env }
  for (const key of ['DOCKER_HOST', 'DOCKER_CONTEXT', 'DOCKER_TLS', 'DOCKER_TLS_VERIFY', 'DOCKER_CERT_PATH']) delete dockerEnvironment[key]

  async function command(binary, args, { env = process.env, cwd = repositoryRoot, timeout = 180_000, allowFailure = false, name = binary, log = true } = {}) {
    const result = await new Promise((resolveCommand, reject) => {
      // Terminate only this fresh group, including a test wrapper's descendants.
      const child = spawn(binary, args, { env, cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
      let stdout = '', stderr = '', stopping
      const killGroup = signal => {
        if (!child.pid) return
        try { process.kill(-child.pid, signal) }
        catch (error) { if (error?.code !== 'ESRCH') throw error }
      }
      const stop = () => {
        if (stopping) return
        killGroup('SIGTERM')
        stopping = wait(5000).then(() => killGroup('SIGKILL'))
      }
      child.stdout.on('data', data => { stdout += data; if (stdout.length > 8_000_000) stop() })
      child.stderr.on('data', data => { stderr += data; if (stderr.length > 8_000_000) stop() })
      const timer = setTimeout(stop, timeout)
      child.once('error', error => { clearTimeout(timer); reject(error) })
      child.once('close', async (code, signal) => {
        clearTimeout(timer)
        try { await stopping; resolveCommand({ code, signal, stdout, stderr }) }
        catch (error) { reject(error) }
      })
    })
    if (log) logs.push({ name, command: [binary, ...args], code: result.code, signal: result.signal, stdout: sanitize(result.stdout), stderr: sanitize(result.stderr) })
    if (result.code !== 0 && !allowFailure) throw new Error(`${name} failed (exit ${result.code ?? result.signal}): ${sanitize(result.stderr || result.stdout).slice(0, 1500)}`)
    return result
  }
  const docker = (args, options = {}) => command('docker', [`--host=${socket}`, ...args], { env: dockerEnvironment, ...options })
  const step = (name, detail) => { summary.steps.push({ name, ...detail }); console.log(JSON.stringify({ step: name, ...detail })) }
  const rows = async (sql, values = []) => (await connection.query(sql, values))[0]
  function childEnvironment(extra = {}) {
    const parsed = new URL(`mysql://${user}:${password}@127.0.0.1:${port}/${database}`)
    parsed.searchParams.set('serverPublicKey', JSON.stringify(serverPublicKey))
    const env = { ...process.env, NODE_ENV: 'test', DATABASE_URL: parsed.href, DEV_DATABASE_URL: parsed.href,
      RUNTIME_PROFILE: 'development', SPINE_MONOREPO_ROOT: repositoryRoot, GOVERNED_EXECUTION_PERSISTENCE: 'mysql',
      ORGANIZATION_MEMORY_PERSISTENCE: 'mysql', GOVERNED_EXECUTION_PREVIEW: '0', ORGANIZATION_MEMORY_PREVIEW: '0',
      RUN_MYSQL_KNOWLEDGE_TEST: '1', MYSQL_KNOWLEDGE_SCOPE_FILE: join(directory, 'scope.json'), MYSQL_KNOWLEDGE_HARNESS_TOKEN: guardToken }
    for (const key of ['PROD_DATABASE_URL', 'REPLIT_DEPLOYMENT', 'ONE_AUTH_JWKS_URL', 'ONE_AUTH_ISSUER', 'ONE_AUTH_AUDIENCE',
      'SPINE_GATEWAY_URL', 'RUN_DB_MIGRATE', 'RUN_MYSQL_RECEIPT_TEST', 'MYSQL_RECEIPT_SCOPE_FILE', 'MYSQL_RECEIPT_HARNESS_TOKEN']) delete env[key]
    return { ...env, ...extra }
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
      await wait(1000)
    }
    throw new Error('mysql_loopback_port_not_published_after_30_seconds')
  }
  async function pinServerPublicKey() {
    const deadline = Date.now() + 90_000
    while (Date.now() < deadline) {
      const result = await docker(['exec', names.container, 'cat', '/var/lib/mysql/public_key.pem'], { name: 'read-disposable-server-public-key', allowFailure: true, log: false })
      if (result.code === 0) {
        try {
          const key = createPublicKey(result.stdout)
          if (key.asymmetricKeyType !== 'rsa') throw new Error('unexpected_key_type')
          serverPublicKey = key.export({ type: 'spki', format: 'pem' }).toString()
          summary.serverPublicKeySha256 = sha256(serverPublicKey)
          step('fixture-server-key-pinned', { sha256: summary.serverPublicKeySha256, source: 'own-labelled-container:/var/lib/mysql/public_key.pem', publicKeyRetrievalEnabled: false })
          return
        } catch { /* MySQL may still be writing the new public file. */ }
      } else if (!/No such file or directory/.test(result.stderr)) throw new Error('mysql_server_public_key_inspection_failed')
      await wait(1000)
    }
    throw new Error('mysql_server_public_key_timeout')
  }
  async function connect() {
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
        await wait(750)
      }
    }
    throw new Error(`mysql_readiness_timeout:${lastCode}`)
  }
  async function migrate(name) {
    const result = await command(process.execPath, [join(repositoryRoot, 'node_modules/tsx/dist/cli.mjs'), 'packages/database/src/migrate.ts'], { env: childEnvironment({ RUN_DB_MIGRATE: '1' }), name })
    const report = JSON.parse(result.stdout.trim().split('\n').at(-1))
    assert.equal(report.migrated, true); assert.equal(report.atomicSchemaRollback, false)
    step(name, report)
    return report
  }
  async function restart() {
    await connection.end(); connection = undefined
    await docker(['restart', '--time', '30', names.container], { timeout: 90_000, name: 'restart-only-disposable-mysql' })
    port = await listenPort(); manifest.port = port
    await writeFile(join(directory, 'scope.json'), JSON.stringify(manifest), { mode: 0o600 })
    connection = await connect()
    assert.equal((await rows('SELECT @@server_uuid AS serverUuid'))[0].serverUuid, summary.server.serverUuid)
    step('mysql-server-restarted', { sameServerUuid: true })
  }
  try {
    const remote = await command('git', ['remote', 'get-url', 'origin'], { log: false })
    if (!/[:/]SpineInnovTech\/spineworkspace-live-1(?:\.git)?$/.test(remote.stdout.trim())) throw new Error('unexpected_source_repository')
    summary.sourceSha = (await command('git', ['rev-parse', 'HEAD'], { name: 'source-sha' })).stdout.trim()
    summary.dirtyPaths = (await command('git', ['status', '--porcelain'], { name: 'source-worktree' })).stdout.trim().split('\n').filter(Boolean)
    summary.sourceHashes = Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, sha256(await readFile(join(repositoryRoot, file)))])))
    summary.imageMetadata = (await docker(['image', 'inspect', pinnedMysqlImage, '--format', '{{.Id}} {{.Os}}/{{.Architecture}}'], { name: 'pinned-image' })).stdout.trim()
    await writeFile(join(directory, 'mysql.env'), `MYSQL_ROOT_PASSWORD=${rootPassword}\nMYSQL_DATABASE=${database}\nMYSQL_USER=${user}\nMYSQL_PASSWORD=${password}\n`, { mode: 0o600 })
    await docker(['network', 'create', '--driver', 'bridge', '--label', `${label}=${runId}`, names.network], { name: 'create-task-network' })
    await docker(['volume', 'create', '--label', `${label}=${runId}`, names.volume], { name: 'create-disposable-volume' })
    summary.containerId = (await docker(['run', '--detach', '--pull=never', '--name', names.container, '--label', `${label}=${runId}`, '--network', names.network, '--publish', '127.0.0.1::3306', '--env-file', join(directory, 'mysql.env'), '--mount', `type=volume,source=${names.volume},target=/var/lib/mysql`, pinnedMysqlImage], { name: 'start-disposable-mysql' })).stdout.trim()
    port = await listenPort(); await pinServerPublicKey()
    manifest = { version: 1, purpose: 'knowledge-authority-v1', runId, database, host: '127.0.0.1', port, user,
      serverPublicKeySha256: summary.serverPublicKeySha256, tenantId: `tenant-${runId}`, workspaceId: `workspace-${runId}`,
      otherTenantId: `tenant-other-${runId}`, otherWorkspaceId: `workspace-other-${runId}`, sourceId: `source-${runId}`,
      actorId: `reader-${runId}`, approverActorId: `approver-${runId}`, deniedActorId: `denied-${runId}`, bindingId: `binding-${runId}`, guardToken }
    await writeFile(join(directory, 'scope.json'), JSON.stringify(manifest), { mode: 0o600 })
    connection = await connect()
    const server = (await rows('SELECT VERSION() AS version,@@version_comment AS versionComment,@@server_uuid AS serverUuid,@@default_storage_engine AS storageEngine,@@sql_mode AS sqlMode'))[0]
    assert.match(server.version, /^8\.4\./); assert.match(server.versionComment, /MySQL/); assert.doesNotMatch(server.version, /MariaDB/i); assert.equal(server.storageEngine, 'InnoDB')
    summary.server = server
    step('real-mysql-ready', { version: server.version, versionComment: server.versionComment, storageEngine: server.storageEngine, host: '127.0.0.1', port })
    await exercise({ manifest, rows, command, childEnvironment, migrate, restart, step, summary, directory, evidenceDirectory, sanitize })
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
    console.log(JSON.stringify({ result: summary.result, evidenceDirectory, cleanupComplete: summary.cleanup.every(item => item.absent !== false), githubActionsProof: false }))
  }
  if (failure) process.exitCode = 1
  return summary
}
