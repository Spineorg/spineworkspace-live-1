import { describe, expect, it } from "vitest";
import { createCloudflareR2ObjectStore, type R2BucketBinding } from "./object-store";

describe("createCloudflareR2ObjectStore", () => {
  it("put/get/delete round-trip through port", async () => {
    const store = new Map<string, Uint8Array>();
    const bucket: R2BucketBinding = {
      async put(key, value) {
        const bytes = value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer);
        store.set(key, bytes);
      },
      async get(key) {
        const body = store.get(key);
        if (!body) return null;
        return { arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) };
      },
      async delete(key) {
        store.delete(key);
      },
    };

    const objectStore = createCloudflareR2ObjectStore(bucket);
    const payload = new TextEncoder().encode("hello");
    const ref = await objectStore.put("k", payload, { contentType: "text/plain", session_id: "s1" });
    expect(ref.key).toBe("k");

    const got = await objectStore.get("k");
    expect(got?.body).toEqual(payload);

    await objectStore.delete("k");
    expect(await objectStore.get("k")).toBeNull();
  });
});
