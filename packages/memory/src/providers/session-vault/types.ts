/**
 * Session Vault provider port — the AWS-backed historical session store
 * (S3 raw archive + S3 Vectors semantic index + Athena lexical index).
 *
 * The backend is injected: `packages/memory` carries no AWS SDK coupling.
 * Concrete implementations live at the wiring edge (e.g. a dev-side CLI
 * shell-out to `spine-vault-search.py`, or an HTTP front for Workers).
 */

/** One raw retrieval hit from the vault. */
export interface SessionVaultHit {
  /** S3 object key, e.g. "session-logs/codex/sessions/…/rollout-….jsonl". */
  objectKey: string;
  /** Vector key / chunk ordinal identifying the chunk within the object. */
  chunkId: string;
  /** Chunk text. */
  text: string;
  /** Originating agent tool (codex | devin | kiro | claude-code | …). */
  tool?: string;
  /** Originating session identifier, when the backend can resolve it. */
  sessionId?: string;
  /** Cosine distance from query embedding (lower = closer). */
  distance?: number;
  /** Source timestamp when known (session/file time, not index time). */
  observedAt?: string;
}

/**
 * Provider-namespaced provenance for a vault-derived record. This is adapter
 * metadata — it is NOT a new canonical evidence ontology.
 */
export interface SessionVaultProvenance {
  provider: "session-vault";
  objectKey: string;
  chunkId: string;
  tool?: string;
  sessionId?: string;
  contentHash?: string;
  indexedAt?: string;
}

/** Injected vault access. Read-only by contract — there are no write methods. */
export interface SessionVaultBackend {
  search(input: { query: string; tool?: string; limit?: number }): Promise<SessionVaultHit[]>;
  getEvidence(ref: string): Promise<SessionVaultHit | null>;
  health(): Promise<{ healthy: boolean; detail?: string }>;
}
