import type {
  ObjectMetadata,
  ObjectRef,
  ObjectStore,
  StoredObject,
} from "@spineworkspace/contracts/infrastructure";

/** Minimal R2 surface — no workers-types in domain contracts. */
export interface R2ObjectBody {
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2PutOptions {
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
}

export interface R2BucketBinding {
  put(key: string, value: string | ArrayBuffer | Uint8Array, options?: R2PutOptions): Promise<unknown>;
  get(key: string): Promise<R2ObjectBody | null>;
  delete(key: string): Promise<void>;
}

function metadataToCustom(meta?: ObjectMetadata): Record<string, string> | undefined {
  if (!meta) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (v !== undefined) out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

export function createCloudflareR2ObjectStore(bucket: R2BucketBinding): ObjectStore {
  return {
    async put(key: string, body: Uint8Array, metadata?: ObjectMetadata): Promise<ObjectRef> {
      await bucket.put(key, body, {
        httpMetadata: metadata?.contentType ? { contentType: metadata.contentType } : undefined,
        customMetadata: metadataToCustom(metadata),
      });
      return { key, size: body.byteLength };
    },

    async get(key: string): Promise<StoredObject | null> {
      const obj = await bucket.get(key);
      if (!obj) return null;
      const buf = new Uint8Array(await obj.arrayBuffer());
      return { key, body: buf };
    },

    async delete(key: string): Promise<void> {
      await bucket.delete(key);
    },
  };
}
