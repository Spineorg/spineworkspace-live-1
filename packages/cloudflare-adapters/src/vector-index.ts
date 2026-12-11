import type {
  VectorIndex,
  VectorQueryMatch,
  VectorRecord,
} from "@spineworkspace/contracts/infrastructure";

export interface VectorizeMatch {
  id: string;
  score: number;
  metadata?: Record<string, string | number | boolean>;
}

export interface VectorizeIndexBinding {
  upsert(
    vectors: Array<{ id: string; values: number[]; metadata?: Record<string, string | number | boolean> }>
  ): Promise<unknown>;
  query(
    vector: number[],
    options: { topK: number; filter?: Record<string, string> }
  ): Promise<{ matches: VectorizeMatch[] }>;
  deleteByIds(ids: string[]): Promise<void>;
}

export function createCloudflareVectorizeIndex(index: VectorizeIndexBinding): VectorIndex {
  return {
    async upsert(records: VectorRecord[]): Promise<void> {
      await index.upsert(
        records.map((r) => ({
          id: r.id,
          values: r.values,
          metadata: r.metadata,
        }))
      );
    },

    async query(vector: number[], topK: number, filter?: Record<string, string>): Promise<VectorQueryMatch[]> {
      const result = await index.query(vector, { topK, filter });
      return (result.matches ?? []).map((m) => ({
        id: m.id,
        score: m.score,
        metadata: m.metadata,
      }));
    },

    async delete(ids: string[]): Promise<void> {
      if (ids.length) await index.deleteByIds(ids);
    },
  };
}
