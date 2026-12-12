/**
 * Evidence, attachments, and artifacts — not R2-shaped API in domain code.
 */

export interface ObjectMetadata {
  contentType?: string;
  tenantId?: string;
  evidenceKind?: string;
  [key: string]: string | undefined;
}

export interface ObjectRef {
  key: string;
  size?: number;
  etag?: string;
}

export interface StoredObject {
  key: string;
  body: Uint8Array;
  metadata?: ObjectMetadata;
}

export interface ObjectStore {
  put(key: string, body: Uint8Array, metadata?: ObjectMetadata): Promise<ObjectRef>;
  get(key: string): Promise<StoredObject | null>;
  delete(key: string): Promise<void>;
}
