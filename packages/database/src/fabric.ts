import { createPool, type Pool } from 'mysql2/promise'
import postgres, { type Sql } from 'postgres'
import type { FabricArtifactManifest, FabricRecord, FabricRelationship, FabricRevision } from '../../../contracts/spine-fabric'

export type FabricScope = { tenantId: string; workspaceId: string }

export type FabricScopeData = {
  records: FabricRecord[]
  artifacts: FabricArtifactManifest[]
  relationships: FabricRelationship[]
  revisions: FabricRevision[]
  projectionIndexCount: number
}

export type FabricPersistentStore = {
  readScope(scope: FabricScope): Promise<FabricScopeData>
  getRecord(scope: FabricScope, id: string): Promise<FabricRecord | null>
  getArtifact(scope: FabricScope, artifactId: string): Promise<(FabricArtifactManifest & { bucketName?: string | null; objectKey?: string | null }) | null>
  close(): Promise<void>
}

type Row = Record<string, unknown>
type Query = (sql: string, params: unknown[]) => Promise<Row[]>

const recordColumns = 'id, tenant_id, workspace_id, schema_version, entity_type, canonical_id, account_id, provider_id, connection_id, external_record_id, evidence, observed_at, version, sync_state, classification, payload'
const artifactColumns = 'artifact_id, tenant_id, workspace_id, canonical_id, kind, storage_class, uri, bucket_name, object_key, mime_type, byte_length, checksum, checksum_basis, version, evidence, availability, readback'

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value === 'string') {
    const parsed: unknown = JSON.parse(value)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {}
  }
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function iso(value: unknown): string | null {
  if (!value) return null
  return value instanceof Date ? value.toISOString() : String(value)
}

function text(value: unknown): string {
  return String(value ?? '')
}

function mapRecord(row: Row): FabricRecord {
  return {
    id: text(row.id),
    tenantId: text(row.tenant_id),
    workspaceId: text(row.workspace_id),
    schemaVersion: text(row.schema_version),
    entityType: text(row.entity_type),
    canonicalId: text(row.canonical_id),
    accountId: row.account_id ? text(row.account_id) : undefined,
    source: {
      providerId: text(row.provider_id),
      connectionId: text(row.connection_id),
      externalRecordId: text(row.external_record_id),
      evidence: text(row.evidence) as FabricRecord['source']['evidence'],
      observedAt: iso(row.observed_at),
    },
    version: Number(row.version),
    syncState: text(row.sync_state),
    classification: text(row.classification),
    payload: jsonObject(row.payload),
  }
}

function publicArtifactUri(row: Row): string {
  const bucket = text(row.bucket_name)
  const key = text(row.object_key)
  if (bucket && key) return `s3://${bucket}/${key.split('/').map(encodeURIComponent).join('/')}`
  const value = text(row.uri)
  try {
    const parsed = new URL(value)
    parsed.username = ''
    parsed.password = ''
    parsed.search = ''
    parsed.hash = ''
    return parsed.toString()
  } catch {
    return value.split(/[?#]/, 1)[0]
  }
}

function mapArtifact(row: Row): FabricArtifactManifest & { bucketName?: string | null; objectKey?: string | null } {
  return {
    artifactId: text(row.artifact_id),
    canonicalId: text(row.canonical_id),
    kind: text(row.kind) as FabricArtifactManifest['kind'],
    storageClass: text(row.storage_class) as FabricArtifactManifest['storageClass'],
    uri: publicArtifactUri(row),
    bucketName: row.bucket_name ? text(row.bucket_name) : null,
    objectKey: row.object_key ? text(row.object_key) : null,
    mimeType: text(row.mime_type),
    byteLength: Number(row.byte_length),
    checksum: text(row.checksum),
    checksumBasis: text(row.checksum_basis) as FabricArtifactManifest['checksumBasis'],
    version: Number(row.version),
    evidence: text(row.evidence) as FabricArtifactManifest['evidence'],
    availability: text(row.availability) as FabricArtifactManifest['availability'],
    readback: text(row.readback) as FabricArtifactManifest['readback'],
  }
}

function mapRelationship(row: Row): FabricRelationship {
  return {
    fromCanonicalId: text(row.from_canonical_id),
    toCanonicalId: text(row.to_canonical_id),
    type: text(row.relationship_type),
    evidence: text(row.evidence) as FabricRelationship['evidence'],
  }
}

function mapRevision(row: Row): FabricRevision {
  return {
    revision: Number(row.revision),
    eventType: text(row.event_type),
    evidence: text(row.evidence) as FabricRevision['evidence'],
    providerDispatched: row.provider_dispatched === true || row.provider_dispatched === 1,
  }
}

export async function createFabricPersistentStore(env: NodeJS.ProcessEnv = process.env): Promise<FabricPersistentStore> {
  const url = env.SPINE_FABRIC_DATABASE_URL || env.DATABASE_URL
  if (!url) throw new Error('fabric_persistent_store_required')
  const parsed = new URL(url)
  if (parsed.username || parsed.password) {
    // Credentials are valid inside a server-side secret URL, but are never logged or returned.
    if (env.NODE_ENV === 'production' && !['postgres:', 'postgresql:', 'mysql:'].includes(parsed.protocol)) throw new Error('fabric_database_protocol_invalid')
  }
  const engine = env.SPINE_FABRIC_DATABASE_ENGINE || (parsed.protocol === 'mysql:' ? 'mysql' : 'postgresql')
  let query: Query
  let close: () => Promise<void>

  if (engine === 'mysql') {
    const pool: Pool = createPool({
      uri: url,
      connectionLimit: 5,
      enableKeepAlive: true,
      ssl: env.NODE_ENV === 'production' || env.REPLIT_DEPLOYMENT === '1' ? { rejectUnauthorized: true } : undefined,
    })
    query = async (sql, params) => {
      const [rows] = await pool.query(sql, params)
      return rows as Row[]
    }
    close = () => pool.end()
  } else if (engine === 'postgresql') {
    const client: Sql = postgres(url, { ssl: env.NODE_ENV === 'production' || env.REPLIT_DEPLOYMENT === '1' ? { rejectUnauthorized: true } : false })
    query = async (sql, params) => await client.unsafe(sql, params as never[]) as Row[]
    close = () => client.end()
  } else {
    throw new Error('fabric_database_engine_invalid')
  }

  const scoped = (scope: FabricScope, suffix = '') => ({
    sql: `tenant_id = ${engine === 'mysql' ? '?' : '$1'} AND workspace_id = ${engine === 'mysql' ? '?' : '$2'}${suffix}`,
    params: [scope.tenantId, scope.workspaceId],
  })
  const placeholder = (index: number) => engine === 'mysql' ? '?' : `$${index}`

  return {
    async readScope(scope) {
      const scopeSql = scoped(scope)
      const [records, artifacts, relationships, revisions, projectionRows] = await Promise.all([
        query(`SELECT ${recordColumns} FROM fabric_records WHERE ${scopeSql.sql} ORDER BY updated_at DESC LIMIT 5000`, scopeSql.params),
        query(`SELECT ${artifactColumns} FROM fabric_artifacts WHERE ${scopeSql.sql} ORDER BY updated_at DESC LIMIT 5000`, scopeSql.params),
        query(`SELECT from_canonical_id, to_canonical_id, relationship_type, evidence FROM fabric_relationships WHERE ${scopeSql.sql} LIMIT 10000`, scopeSql.params),
        query(`SELECT revision, event_type, evidence, provider_dispatched FROM fabric_revisions WHERE ${scopeSql.sql} ORDER BY revision DESC LIMIT 30`, scopeSql.params),
        query(`SELECT COUNT(*) AS count FROM fabric_projection_indexes WHERE ${scopeSql.sql}`, scopeSql.params),
      ])
      return {
        records: records.map(mapRecord),
        artifacts: artifacts.map(mapArtifact),
        relationships: relationships.map(mapRelationship),
        revisions: revisions.map(mapRevision),
        projectionIndexCount: Number(projectionRows[0]?.count ?? 0),
      }
    },
    async getRecord(scope, id) {
      const scopeSql = scoped(scope, ` AND (id = ${placeholder(3)} OR canonical_id = ${placeholder(4)})`)
      const rows = await query(`SELECT ${recordColumns} FROM fabric_records WHERE ${scopeSql.sql} LIMIT 2`, [...scopeSql.params, id, id])
      if (rows.length > 1) throw new Error('fabric_record_identity_ambiguous')
      return rows[0] ? mapRecord(rows[0]) : null
    },
    async getArtifact(scope, artifactId) {
      const scopeSql = scoped(scope, ` AND artifact_id = ${placeholder(3)}`)
      const rows = await query(`SELECT ${artifactColumns} FROM fabric_artifacts WHERE ${scopeSql.sql} LIMIT 1`, [...scopeSql.params, artifactId])
      return rows[0] ? mapArtifact(rows[0]) : null
    },
    close,
  }
}
