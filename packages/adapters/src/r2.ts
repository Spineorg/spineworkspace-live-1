import type { BlobStoreAdapter } from "./store-contracts";

/** Cloudflare R2 binding — implements {@link BlobStoreAdapter}. */
export interface R2Adapter extends BlobStoreAdapter {
  signedGetUrl(key: string, expiresInSeconds: number): Promise<string>;
}
