import type { KnowledgeRecord, KnowledgeScope, KnowledgeSnapshot, KnowledgeTransaction, VersionedKnowledgeStore } from "../../services/knowledge/src/sync/contracts";
export declare class JsonFixtureKnowledgeStore implements VersionedKnowledgeStore {
  constructor(path: string, options?: { faultBeforeCommit?: () => Promise<void> | void });
  transaction<T>(work: (transaction: KnowledgeTransaction) => Promise<T> | T): Promise<T>;
  listLatest(scope: KnowledgeScope): Promise<KnowledgeRecord[]>;
  snapshot(): Promise<KnowledgeSnapshot>;
}
