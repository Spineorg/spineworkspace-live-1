import { describe, expect, it } from "vitest";
import { createCloudflareVectorizeIndex, type VectorizeIndexBinding } from "./vector-index";

describe("createCloudflareVectorizeIndex", () => {
  it("upsert and query through port", async () => {
    const vectors = new Map<string, number[]>();
    const index: VectorizeIndexBinding = {
      async upsert(records) {
        for (const r of records) vectors.set(r.id, r.values);
      },
      async query(_vector, options) {
        const id = [...vectors.keys()][0];
        return { matches: id ? [{ id, score: 0.99, metadata: { source: "test" } }] : [] };
      },
      async deleteByIds(ids) {
        for (const id of ids) vectors.delete(id);
      },
    };

    const vectorIndex = createCloudflareVectorizeIndex(index);
    await vectorIndex.upsert([{ id: "a", values: [0.1, 0.2], metadata: { source: "test" } }]);
    const matches = await vectorIndex.query([0.1, 0.2], 1);
    expect(matches[0]?.id).toBe("a");
    await vectorIndex.delete(["a"]);
    expect(vectors.size).toBe(0);
  });
});
