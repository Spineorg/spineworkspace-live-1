import { createHash, createPublicKey } from 'node:crypto'
import { lstatSync, readFileSync } from 'node:fs'
import { basename, dirname, isAbsolute } from 'node:path'

/** Only the generated private disposable harness can opt in to database access. */
export function readKnowledgeMysqlScope() {
  try {
    if (process.env.RUN_MYSQL_KNOWLEDGE_TEST !== '1') throw new Error()
    const filename = process.env.MYSQL_KNOWLEDGE_SCOPE_FILE
    if (!filename || !isAbsolute(filename) || basename(filename) !== 'scope.json') throw new Error()
    const directory = dirname(filename), parent = lstatSync(directory), file = lstatSync(filename)
    if (!/^spine-knowledge-mysql-[A-Za-z0-9]+$/.test(basename(directory)) || !parent.isDirectory() || parent.isSymbolicLink()
      || (parent.mode & 0o777) !== 0o700 || !file.isFile() || file.isSymbolicLink() || (file.mode & 0o777) !== 0o600) throw new Error()
    const manifest = JSON.parse(readFileSync(filename, 'utf8'))
    if (manifest.version !== 1 || manifest.purpose !== 'knowledge-authority-v1' || !/^[a-z0-9]{8,40}$/.test(manifest.runId)
      || manifest.database !== `spine_knowledge_${manifest.runId}` || manifest.host !== '127.0.0.1'
      || !Number.isInteger(manifest.port) || manifest.port < 1024 || manifest.port > 65535
      || manifest.user !== `fixture_${manifest.runId}` || manifest.user.length > 32
      || typeof manifest.guardToken !== 'string' || manifest.guardToken.length < 24
      || manifest.guardToken !== process.env.MYSQL_KNOWLEDGE_HARNESS_TOKEN
      || !/^[a-f0-9]{64}$/.test(manifest.serverPublicKeySha256)) throw new Error()
    for (const [field, prefix] of Object.entries({ tenantId: 'tenant', workspaceId: 'workspace', otherTenantId: 'tenant-other',
      otherWorkspaceId: 'workspace-other', sourceId: 'source', actorId: 'reader', approverActorId: 'approver', deniedActorId: 'denied', bindingId: 'binding' })) {
      if (manifest[field] !== `${prefix}-${manifest.runId}`) throw new Error()
    }
    const url = process.env.DATABASE_URL
    if (!url || url !== process.env.DEV_DATABASE_URL) throw new Error()
    const parsed = new URL(url)
    if (parsed.protocol !== 'mysql:' || parsed.hostname !== manifest.host || Number(parsed.port) !== manifest.port
      || parsed.pathname !== `/${manifest.database}` || decodeURIComponent(parsed.username) !== manifest.user
      || !parsed.password || parsed.hash || process.env.NODE_ENV !== 'test') throw new Error()
    const entries = [...parsed.searchParams]
    if (entries.length !== 1 || entries[0][0] !== 'serverPublicKey') throw new Error()
    const key = JSON.parse(entries[0][1])
    if (typeof key !== 'string' || !key.startsWith('-----BEGIN PUBLIC KEY-----\n') || !key.endsWith('-----END PUBLIC KEY-----\n')
      || createPublicKey(key).asymmetricKeyType !== 'rsa'
      || createHash('sha256').update(key).digest('hex') !== manifest.serverPublicKeySha256) throw new Error()
    return { manifest, url }
  } catch {
    // No URLs, secrets, manifest values or parser errors may reach test output.
    throw new Error('mysql_knowledge_harness_configuration_invalid')
  }
}
