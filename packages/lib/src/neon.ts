import type { SpineEvent } from "@spineworkspace/types";
import OpenAI from "openai";
import { S3Client, PutObjectCommand, GetObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Neon/Postgres database utilities
// Note: Actual implementation would use @neondatabase/serverless or pg

// ─── Neon Auth ───────────────────────────────────────────────────────────────

export interface NeonAuthConfig {
  baseUrl: string;
  jwksUrl: string;
}

export function getNeonAuthConfig(env: NodeJS.ProcessEnv = process.env): NeonAuthConfig {
  const baseUrl = env.NEON_AUTH_BASE_URL;
  const jwksUrl = env.NEON_AUTH_JWKS_URL;
  if (!baseUrl || !jwksUrl) {
    throw new Error("NEON_AUTH_BASE_URL and NEON_AUTH_JWKS_URL must be set (run `neon env pull`)");
  }
  return { baseUrl, jwksUrl };
}

// ─── Neon AI Gateway ─────────────────────────────────────────────────────────
// OpenAI-compatible endpoint backed by Databricks Unity AI Gateway.

let _neonAIGateway: OpenAI | null = null;

export function createNeonAIGateway(env: NodeJS.ProcessEnv = process.env): OpenAI {
  const baseURL = env.NEON_AI_GATEWAY_BASE_URL;
  const apiKey = env.NEON_AI_GATEWAY_TOKEN;
  if (!baseURL || !apiKey) {
    throw new Error(
      "NEON_AI_GATEWAY_BASE_URL and NEON_AI_GATEWAY_TOKEN must be set (run `neon env pull`)"
    );
  }
  return new OpenAI({ baseURL: `${baseURL}/v1`, apiKey });
}

/** Lazy shared client for the branch's AI Gateway. */
export function neonAIGateway(): OpenAI {
  if (!_neonAIGateway) {
    _neonAIGateway = createNeonAIGateway();
  }
  return _neonAIGateway;
}

// ─── Neon Object Storage ─────────────────────────────────────────────────────
// S3-compatible bucket storage that branches with the project.
// Env pulled by `neon env pull`: AWS_ENDPOINT_URL_S3, AWS_REGION,
// AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY.

export const NEON_ASSETS_BUCKET = "assets";

export function createNeonStorageClient(env: NodeJS.ProcessEnv = process.env): S3Client {
  const endpoint = env.AWS_ENDPOINT_URL_S3;
  const region = env.AWS_REGION;
  const accessKeyId = env.AWS_ACCESS_KEY_ID;
  const secretAccessKey = env.AWS_SECRET_ACCESS_KEY;
  if (!endpoint || !region || !accessKeyId || !secretAccessKey) {
    throw new Error(
      "AWS_ENDPOINT_URL_S3, AWS_REGION, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY must be set (run `neon env pull`)"
    );
  }
  return new S3Client({
    endpoint,
    region,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: true,
  });
}

export async function putAsset(
  key: string,
  body: string | Uint8Array,
  bucket: string = NEON_ASSETS_BUCKET,
  client: S3Client = createNeonStorageClient()
): Promise<void> {
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body }));
}

/** Presigned GET URL for viewing/downloading an object. */
export async function getAssetViewUrl(
  key: string,
  expiresIn = 3600,
  bucket: string = NEON_ASSETS_BUCKET,
  client: S3Client = createNeonStorageClient()
): Promise<string> {
  return getSignedUrl(client, new GetObjectCommand({ Bucket: bucket, Key: key }), { expiresIn });
}


export interface DatabaseConfig {
  connectionString: string;
}

// Placeholder for database client initialization
export function createDbClient(_config: DatabaseConfig) {
  // In production, use @neondatabase/serverless or pg
  return {
    query<T>(_sql: string, _params?: unknown[]): Promise<T[]> {
      return Promise.reject(new Error("Database client not implemented"));
    },
  };
}

// Save a SpineEvent to the database
export function saveEvent(event: SpineEvent): Promise<void> {
  // Implementation would insert into events table
  console.warn("saveEvent not implemented:", event.id);
  return Promise.resolve();
}

// Get events by source
export function getEventsBySource(source: string, limit = 100): Promise<SpineEvent[]> {
  // Implementation would query events table
  console.warn("getEventsBySource not implemented:", source, limit);
  return Promise.resolve([]);
}

// Get event by ID
export function getEventById(id: string): Promise<SpineEvent | null> {
  // Implementation would query events table
  console.warn("getEventById not implemented:", id);
  return Promise.resolve(null);
}
