/** Rebuildable D1 handoff ordering, never canonical acceptance authority. */
export interface CanonicalCacheProof {
  canonicalId: string;
  version: number;
  eventId: string;
  eventHash: string;
}
export interface CacheHandoffRecord {
  id: string;
  tenant_id: string;
  type: string;
  source_tool: string;
  source_id: string;
  data: string;
  updated_at: string;
}
interface Marker {
  canonical_id: string;
  canonical_version: number;
  event_id: string;
  event_hash: string;
  payload_hash: string;
  record_updated_at: string;
}

async function rowHash(row: CacheHandoffRecord): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify([
        row.id,
        row.tenant_id,
        row.type,
        row.source_tool,
        row.source_id,
        row.data,
        row.updated_at,
      ])
    )
  );
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function prepareCanonicalCacheHandoff(
  db: D1Database,
  table: string,
  record: CacheHandoffRecord,
  proof: CanonicalCacheProof
) {
  if (
    !/^(decide|build|grow|run|cross)_data$/.test(table) ||
    !proof.canonicalId ||
    !Number.isSafeInteger(proof.version) ||
    proof.version < 1 ||
    !/^[a-f0-9]{64}$/.test(proof.eventId) ||
    !/^[a-f0-9]{64}$/.test(proof.eventHash)
  ) {
    throw new Error("entity_cache_proof_invalid");
  }
  const scope = [record.tenant_id, record.type, record.id];
  const hash = await rowHash(record);
  const read = async () => {
    const marker = await db
      .prepare(
        `SELECT canonical_id, canonical_version, event_id, event_hash,
      payload_hash, record_updated_at FROM pipeline_entity_cache_handoffs
      WHERE tenant_id = ? AND entity_type = ? AND record_id = ?`
      )
      .bind(...scope)
      .first<Marker>();
    const row = await db
      .prepare(
        `SELECT id, tenant_id, type, source_tool, source_id, data, updated_at
      FROM ${table} WHERE id = ? AND tenant_id = ?`
      )
      .bind(record.id, record.tenant_id)
      .first<CacheHandoffRecord>();
    if (
      marker &&
      (!row ||
        marker.canonical_id !== proof.canonicalId ||
        !Number.isSafeInteger(marker.canonical_version) ||
        marker.canonical_version < 1 ||
        marker.record_updated_at !== row.updated_at ||
        marker.payload_hash !== (await rowHash(row)))
    ) {
      throw new Error("entity_cache_watermark_diverged");
    }
    if (row && !marker) throw new Error("entity_cache_watermark_missing");
    return { marker, row };
  };
  const exact = (marker: Marker) =>
    marker.canonical_version === proof.version &&
    marker.event_id === proof.eventId &&
    marker.event_hash === proof.eventHash &&
    marker.payload_hash === hash &&
    marker.record_updated_at === record.updated_at;
  const current = await read();
  if (current.marker && current.marker.canonical_version > proof.version) {
    return { superseded: true as const };
  }
  if (
    current.marker &&
    current.marker.canonical_version === proof.version &&
    !exact(current.marker)
  ) {
    throw new Error("entity_cache_version_conflict");
  }

  const markerGuard = current.marker
    ? {
        sql: `EXISTS (SELECT 1 FROM pipeline_entity_cache_handoffs
        WHERE tenant_id = ? AND entity_type = ? AND record_id = ? AND canonical_id = ?
          AND canonical_version = ? AND event_id = ? AND event_hash = ? AND payload_hash = ? AND record_updated_at = ?)`,
        values: [
          ...scope,
          current.marker.canonical_id,
          current.marker.canonical_version,
          current.marker.event_id,
          current.marker.event_hash,
          current.marker.payload_hash,
          current.marker.record_updated_at,
        ],
      }
    : {
        sql: `NOT EXISTS (SELECT 1 FROM pipeline_entity_cache_handoffs
        WHERE tenant_id = ? AND entity_type = ? AND record_id = ?)`,
        values: scope,
      };
  const rowGuard = current.row
    ? {
        sql: `EXISTS (SELECT 1 FROM ${table} WHERE id = ? AND tenant_id = ? AND type = ?
        AND source_tool = ? AND source_id = ? AND data = ? AND updated_at = ?)`,
        values: [
          record.id,
          record.tenant_id,
          current.row.type,
          current.row.source_tool,
          current.row.source_id,
          current.row.data,
          current.row.updated_at,
        ],
      }
    : { sql: `NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ?)`, values: [record.id] };
  const guard = {
    sql: `${markerGuard.sql} AND ${rowGuard.sql}`,
    values: [...markerGuard.values, ...rowGuard.values],
  };
  const statement = db
    .prepare(
      `INSERT INTO pipeline_entity_cache_handoffs
      (tenant_id, entity_type, record_id, canonical_id, canonical_version, event_id, event_hash, payload_hash, record_updated_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ${markerGuard.sql} AND EXISTS (SELECT 1 FROM ${table}
      WHERE id = ? AND tenant_id = ? AND type = ? AND source_tool = ? AND source_id = ? AND data = ? AND updated_at = ?)
    ON CONFLICT(tenant_id, entity_type, record_id) DO UPDATE SET
      canonical_version = excluded.canonical_version, event_id = excluded.event_id,
      event_hash = excluded.event_hash, payload_hash = excluded.payload_hash,
      record_updated_at = excluded.record_updated_at
    WHERE pipeline_entity_cache_handoffs.canonical_id = excluded.canonical_id
      AND pipeline_entity_cache_handoffs.canonical_version <= excluded.canonical_version`
    )
    .bind(
      ...scope,
      proof.canonicalId,
      proof.version,
      proof.eventId,
      proof.eventHash,
      hash,
      record.updated_at,
      ...markerGuard.values,
      record.id,
      record.tenant_id,
      record.type,
      record.source_tool,
      record.source_id,
      record.data,
      record.updated_at
    );
  return {
    superseded: false as const,
    guard,
    statement,
    async readback(): Promise<"written" | "superseded"> {
      const retained = await read();
      if (!retained.marker) throw new Error("entity_cache_handoff_readback_unconfirmed");
      if (retained.marker.canonical_version > proof.version) return "superseded";
      if (!exact(retained.marker)) throw new Error("entity_cache_handoff_readback_unconfirmed");
      return "written";
    },
  };
}
