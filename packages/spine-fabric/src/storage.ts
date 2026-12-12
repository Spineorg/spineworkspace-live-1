import { S3Client, HeadObjectCommand, type S3ClientConfig } from '@aws-sdk/client-s3'

export type S3Provider = 'r2' | 's3' | 'spaces'

export type FabricStorageConfig = {
  provider: S3Provider
  endpoint?: string
  region: string
  bucket: string
  accessKeyId?: string
  secretAccessKey?: string
  forcePathStyle?: boolean
}

export type FabricReadbackResult = {
  availability: 'manifest_only' | 'observed' | 'unavailable'
  readback: 'not_observed' | 'observed' | 'mismatch' | 'failed'
  evidence: 'synthetic_fixture' | 'persisted_declaration' | 'source_observed' | 'provider_readback'
  byteLength?: number
  contentType?: string
  lastModified?: string
  etag?: string
  error?: string
}

export type FabricObjectDescriptor = {
  key: string
  bucket?: string
}

const PROVIDERS: S3Provider[] = ['r2', 's3', 'spaces']

export function isProduction(): boolean {
  return process.env.NODE_ENV === 'production' || process.env.REPLIT_DEPLOYMENT === '1'
}

export function resolveStorageConfig(env: NodeJS.ProcessEnv = process.env): FabricStorageConfig | null {
  const provider = env.SPINE_FABRIC_OBJECT_PROVIDER as S3Provider | undefined
  const endpoint = env.SPINE_FABRIC_OBJECT_ENDPOINT
  const region = env.SPINE_FABRIC_OBJECT_REGION
  const bucket = env.SPINE_FABRIC_OBJECT_BUCKET
  const accessKeyId = env.SPINE_FABRIC_OBJECT_ACCESS_KEY_ID || env.R2_ACCESS_KEY_ID
  const secretAccessKey = env.SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY || env.R2_SECRET_ACCESS_KEY

  if (!provider || !region || !bucket) {
    return null
  }

  if (!PROVIDERS.includes(provider)) {
    return null
  }

  // S3 on AWS can use default credentials and endpoint; R2/Spaces require them.
  if (provider !== 's3') {
    if (!endpoint || !accessKeyId || !secretAccessKey) {
      return null
    }
  }

  return {
    provider,
    endpoint,
    region,
    bucket,
    accessKeyId,
    secretAccessKey,
    forcePathStyle: env.SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE === '1',
  }
}

export function validateStorageConfig(config: FabricStorageConfig): { valid: boolean; errors: string[] } {
  const errors: string[] = []

  if (!config.bucket || config.bucket.length < 3 || config.bucket.length > 63) {
    errors.push('Bucket name must be between 3 and 63 characters.')
  }

  if (config.bucket && !/^[a-z0-9][a-z0-9.-]*[a-z0-9]$/.test(config.bucket)) {
    errors.push('Bucket name contains invalid characters.')
  }

  if (config.endpoint) {
    let url: URL
    try {
      url = new URL(config.endpoint)
    } catch {
      errors.push('Endpoint must be a valid URL.')
      return { valid: false, errors }
    }

    if (isProduction() && url.protocol !== 'https:') {
      errors.push('Production endpoints must use HTTPS.')
    }

    if (url.username || url.password || url.search || url.hash) {
      errors.push('Endpoint must not contain credentials, query parameters, or fragments.')
    }
  }

  if (!config.region) {
    errors.push('Region is required.')
  }

  // R2 and Spaces require explicit credentials and endpoint.
  if (config.provider !== 's3') {
    if (!config.endpoint) {
      errors.push('Endpoint is required for R2 and Spaces.')
    }
    if (!config.accessKeyId) {
      errors.push('Access key ID is required for R2 and Spaces.')
    }
    if (!config.secretAccessKey) {
      errors.push('Secret access key is required for R2 and Spaces.')
    }
  }

  return { valid: errors.length === 0, errors }
}

export function createS3Client(config: FabricStorageConfig, injected?: S3Client): S3Client {
  if (injected) return injected

  const clientConfig: S3ClientConfig = {
    region: config.region,
  }

  if (config.endpoint) {
    clientConfig.endpoint = config.endpoint
  }

  if (config.forcePathStyle !== undefined) {
    clientConfig.forcePathStyle = config.forcePathStyle
  }

  if (config.accessKeyId && config.secretAccessKey) {
    clientConfig.credentials = {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    }
  }

  return new S3Client(clientConfig)
}

export async function headObject(
  client: S3Client,
  descriptor: FabricObjectDescriptor,
  config: FabricStorageConfig,
): Promise<FabricReadbackResult> {
  const bucket = descriptor.bucket ?? config.bucket
  const key = descriptor.key

  if (!bucket || !key) {
    return {
      availability: 'manifest_only',
      readback: 'failed',
      evidence: 'persisted_declaration',
      error: 'Bucket and key are required.',
    }
  }

  try {
    const command = new HeadObjectCommand({ Bucket: bucket, Key: key })
    const response = await client.send(command)

    return {
      availability: 'observed',
      readback: 'observed',
      evidence: 'provider_readback',
      byteLength: response.ContentLength ?? undefined,
      contentType: response.ContentType ?? undefined,
      lastModified: response.LastModified?.toISOString() ?? undefined,
      etag: response.ETag ?? undefined,
    }
  } catch (error) {
    const err = error as Error & { name?: string; $metadata?: { httpStatusCode?: number } }
    const statusCode = err.$metadata?.httpStatusCode ?? 0

    if (statusCode === 404 || err.name === 'NotFound' || err.name === 'NoSuchKey') {
      return {
        availability: 'unavailable',
        readback: 'failed',
        evidence: 'provider_readback',
        error: 'Object not found.',
      }
    }

    if (statusCode === 403 || err.name === 'Forbidden') {
      return {
        availability: 'manifest_only',
        readback: 'failed',
        evidence: 'provider_readback',
        error: 'Access denied.',
      }
    }

    if (err.name === 'TimeoutError' || err.name === 'RequestTimeout' || err.name === 'NetworkError') {
      return {
        availability: 'manifest_only',
        readback: 'failed',
        evidence: 'persisted_declaration',
        error: 'Network or transport failure.',
      }
    }

    return {
      availability: 'manifest_only',
      readback: 'failed',
      evidence: 'persisted_declaration',
      error: 'Storage request failed.',
    }
  }
}

export async function readbackManifest(
  client: S3Client,
  descriptor: FabricObjectDescriptor,
  config: FabricStorageConfig,
  declaredByteLength?: number,
): Promise<FabricReadbackResult> {
  const result = await headObject(client, descriptor, config)

  if (result.readback !== 'observed') {
    return result
  }

  if (declaredByteLength !== undefined && result.byteLength !== declaredByteLength) {
    return {
      ...result,
      readback: 'mismatch',
      evidence: 'provider_readback',
      error: 'Byte length mismatch.',
    }
  }

  return result
}
