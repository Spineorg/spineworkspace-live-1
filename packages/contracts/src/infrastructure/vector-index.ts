/**
 * Governed embeddings — candidate links, not canonical relationships.
 */

export interface VectorRecord {
  id: string;
  values: number[];
  metadata?: Record<string, string | number | boolean>;
}

export interface VectorQueryMatch {
  id: string;
  score: number;
  metadata?: Record<string, string | number | boolean>;
}

export interface VectorIndex {
  upsert(records: VectorRecord[]): Promise<void>;
  query(vector: number[], topK: number, filter?: Record<string, string>): Promise<VectorQueryMatch[]>;
  delete(ids: string[]): Promise<void>;
}
