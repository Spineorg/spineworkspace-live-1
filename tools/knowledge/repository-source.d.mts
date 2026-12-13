import type { KnowledgeRecord, KnowledgeSource, KnowledgeSyncPage, VerifiedKnowledgeEvent } from "../../services/knowledge/src/sync/contracts";
export declare const AUTHORIZED_REPOSITORY: "SpineInnovTech/spineworkspace-live-1";
export interface RepositoryApprovalBinding {
  repository: string; path: string; commitSha: string; blobSha: string | null; contentSha256: string;
  source: KnowledgeSource; access: KnowledgeRecord["access"]; category: KnowledgeRecord["category"];
}
export interface RepositoryApprovalReceipt {
  state: "approved" | "revoked"; revision: number; binding: RepositoryApprovalBinding;
}
export interface RepositorySourceManifest {
  schemaVersion: 1; manifestId: string; configFingerprint: string;
  repository: string; mode: "synthetic_local_git" | "verified_local_repository";
  source: KnowledgeSource; allowedPaths: string[]; access: KnowledgeRecord["access"]; category: KnowledgeRecord["category"];
  refSelector: string; maxBlobBytes: number; rootCommit: string; headSha: string; commits: string[]; totalPositions: number;
  coverage: { firstParentOnly: true; exactPathsOnly: true; renameIdentityPreserved: false; remoteFetch: false };
  gaps: string[];
}
export interface RepositorySourceConfig {
  repositoryPath: string; ref: string; expectedHeadSha: string; source: KnowledgeSource;
  allowedPaths: string[]; access: KnowledgeRecord["access"]; category: KnowledgeRecord["category"];
  previousManifest?: RepositorySourceManifest;
  /** Server-owned receipt lookup. null means no new decision; higher receipt
   * revisions explicitly revoke earlier approvals. Missing known authority or
   * read failure must throw, never return null. This is not live reauthorization. */
  approvalResolver?: (binding: RepositoryApprovalBinding) => RepositoryApprovalReceipt | null | undefined | Promise<RepositoryApprovalReceipt | null | undefined>;
  maxBlobBytes?: number; timeoutMs?: number; maxCommits?: number;
}
export interface RepositorySource {
  manifest: RepositorySourceManifest;
  readPage(options: { fromPosition: number; pageSize?: number }): Promise<KnowledgeSyncPage>;
  reconcile(options: { positions: number[] }): Promise<VerifiedKnowledgeEvent[]>;
}
export declare function createRepositorySource(config: RepositorySourceConfig): Promise<RepositorySource>;
export declare function createSyntheticRepositorySource(config: RepositorySourceConfig & { fixtureIdentity: { kind: "synthetic_local_git"; repository: string; origin: string } }): Promise<RepositorySource>;
