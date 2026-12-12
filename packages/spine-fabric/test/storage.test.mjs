import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveStorageConfig,
  validateStorageConfig,
  headObject,
  readbackManifest,
  createS3Client,
  isProduction,
} from '../dist/storage.js'

const r2Config = {
  provider: 'r2',
  endpoint: 'https://fake.r2.cloudflarestorage.com',
  region: 'auto',
  bucket: 'fabric-test',
  accessKeyId: 'FAKEKEYID',
  secretAccessKey: 'FAKESECRETKEY',
}

const s3Config = {
  provider: 's3',
  region: 'us-east-1',
  bucket: 'fabric-test',
}

function mockClient(responses) {
  let callIndex = 0
  return {
    send: async (command) => {
      const res = responses[callIndex++]
      if (res instanceof Error) throw res
      return res
    },
  }
}

function notFoundError() {
  const err = new Error('NotFound')
  err.name = 'NotFound'
  err.$metadata = { httpStatusCode: 404 }
  return err
}

function forbiddenError() {
  const err = new Error('Forbidden')
  err.name = 'Forbidden'
  err.$metadata = { httpStatusCode: 403 }
  return err
}

function timeoutError() {
  const err = new Error('Request timeout')
  err.name = 'TimeoutError'
  return err
}

function networkError() {
  const err = new Error('Network error')
  err.name = 'NetworkError'
  return err
}

function genericError() {
  const err = new Error('Something went wrong')
  err.name = 'InternalError'
  return err
}

test('resolveStorageConfig returns null when required env is incomplete', () => {
  assert.equal(resolveStorageConfig({}), null)
  assert.equal(resolveStorageConfig({ SPINE_FABRIC_OBJECT_PROVIDER: 'r2' }), null)
})

test('resolveStorageConfig parses full env for R2', () => {
  const env = {
    SPINE_FABRIC_OBJECT_PROVIDER: 'r2',
    SPINE_FABRIC_OBJECT_ENDPOINT: 'https://r2.example.com',
    SPINE_FABRIC_OBJECT_REGION: 'auto',
    SPINE_FABRIC_OBJECT_BUCKET: 'my-bucket',
    SPINE_FABRIC_OBJECT_ACCESS_KEY_ID: 'key',
    SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY: 'secret',
    SPINE_FABRIC_OBJECT_FORCE_PATH_STYLE: '1',
  }
  const config = resolveStorageConfig(env)
  assert.equal(config.provider, 'r2')
  assert.equal(config.endpoint, 'https://r2.example.com')
  assert.equal(config.region, 'auto')
  assert.equal(config.bucket, 'my-bucket')
  assert.equal(config.accessKeyId, 'key')
  assert.equal(config.secretAccessKey, 'secret')
  assert.equal(config.forcePathStyle, true)
})

test('resolveStorageConfig allows S3 without endpoint or credentials', () => {
  const env = {
    SPINE_FABRIC_OBJECT_PROVIDER: 's3',
    SPINE_FABRIC_OBJECT_REGION: 'us-east-1',
    SPINE_FABRIC_OBJECT_BUCKET: 'aws-bucket',
  }
  const config = resolveStorageConfig(env)
  assert.equal(config.provider, 's3')
  assert.equal(config.endpoint, undefined)
  assert.equal(config.accessKeyId, undefined)
  assert.equal(config.secretAccessKey, undefined)
})

test('resolveStorageConfig rejects R2 without endpoint or credentials', () => {
  const env = {
    SPINE_FABRIC_OBJECT_PROVIDER: 'r2',
    SPINE_FABRIC_OBJECT_REGION: 'auto',
    SPINE_FABRIC_OBJECT_BUCKET: 'my-bucket',
  }
  assert.equal(resolveStorageConfig(env), null)

  const withEndpoint = {
    ...env,
    SPINE_FABRIC_OBJECT_ENDPOINT: 'https://r2.example.com',
  }
  assert.equal(resolveStorageConfig(withEndpoint), null)
})

test('resolveStorageConfig falls back to R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY', () => {
  const env = {
    SPINE_FABRIC_OBJECT_PROVIDER: 'r2',
    SPINE_FABRIC_OBJECT_ENDPOINT: 'https://r2.example.com',
    SPINE_FABRIC_OBJECT_REGION: 'auto',
    SPINE_FABRIC_OBJECT_BUCKET: 'my-bucket',
    R2_ACCESS_KEY_ID: 'fallback-key',
    R2_SECRET_ACCESS_KEY: 'fallback-secret',
  }
  const config = resolveStorageConfig(env)
  assert.equal(config.accessKeyId, 'fallback-key')
  assert.equal(config.secretAccessKey, 'fallback-secret')
})

test('resolveStorageConfig prefers SPINE_FABRIC_OBJECT_ACCESS_KEY_ID over R2 fallback', () => {
  const env = {
    SPINE_FABRIC_OBJECT_PROVIDER: 'r2',
    SPINE_FABRIC_OBJECT_ENDPOINT: 'https://r2.example.com',
    SPINE_FABRIC_OBJECT_REGION: 'auto',
    SPINE_FABRIC_OBJECT_BUCKET: 'my-bucket',
    SPINE_FABRIC_OBJECT_ACCESS_KEY_ID: 'primary-key',
    SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY: 'primary-secret',
    R2_ACCESS_KEY_ID: 'fallback-key',
    R2_SECRET_ACCESS_KEY: 'fallback-secret',
  }
  const config = resolveStorageConfig(env)
  assert.equal(config.accessKeyId, 'primary-key')
  assert.equal(config.secretAccessKey, 'primary-secret')
})

test('resolveStorageConfig rejects unknown provider', () => {
  const env = {
    SPINE_FABRIC_OBJECT_PROVIDER: 'azure',
    SPINE_FABRIC_OBJECT_ENDPOINT: 'https://azure.example.com',
    SPINE_FABRIC_OBJECT_REGION: 'eastus',
    SPINE_FABRIC_OBJECT_BUCKET: 'bucket',
    SPINE_FABRIC_OBJECT_ACCESS_KEY_ID: 'key',
    SPINE_FABRIC_OBJECT_SECRET_ACCESS_KEY: 'secret',
  }
  assert.equal(resolveStorageConfig(env), null)
})

test('validateStorageConfig accepts valid R2 config', () => {
  const result = validateStorageConfig(r2Config)
  assert.equal(result.valid, true)
  assert.equal(result.errors.length, 0)
})

test('validateStorageConfig accepts valid S3 config without endpoint or credentials', () => {
  const result = validateStorageConfig(s3Config)
  assert.equal(result.valid, true)
  assert.equal(result.errors.length, 0)
})

test('validateStorageConfig rejects invalid bucket names', () => {
  const short = validateStorageConfig({ ...r2Config, bucket: 'ab' })
  assert.equal(short.valid, false)
  assert.ok(short.errors.some(e => e.includes('Bucket name')))

  const invalid = validateStorageConfig({ ...r2Config, bucket: 'invalid_bucket!' })
  assert.equal(invalid.valid, false)
  assert.ok(invalid.errors.some(e => e.includes('invalid characters')))
})

test('validateStorageConfig rejects non-URL endpoint', () => {
  const result = validateStorageConfig({ ...r2Config, endpoint: 'not-a-url' })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some(e => e.includes('valid URL')))
})

test('validateStorageConfig rejects credential-bearing endpoint', () => {
  const result = validateStorageConfig({ ...r2Config, endpoint: 'https://user:pass@s3.example.com' })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some(e => e.includes('credentials')))
  const query = validateStorageConfig({ ...r2Config, endpoint: 'https://s3.example.com?token=example' })
  assert.equal(query.valid, false)
  assert.ok(query.errors.some(e => e.includes('query parameters')))
})

test('validateStorageConfig enforces HTTPS in production', () => {
  const original = process.env.NODE_ENV
  process.env.NODE_ENV = 'production'
  try {
    const result = validateStorageConfig({ ...r2Config, endpoint: 'http://s3.example.com' })
    assert.equal(result.valid, false)
    assert.ok(result.errors.some(e => e.includes('HTTPS')))
  } finally {
    process.env.NODE_ENV = original
  }
})

test('validateStorageConfig enforces HTTPS on Replit deployment', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalReplit = process.env.REPLIT_DEPLOYMENT
  process.env.NODE_ENV = 'development'
  process.env.REPLIT_DEPLOYMENT = '1'
  try {
    const result = validateStorageConfig({ ...r2Config, endpoint: 'http://s3.example.com' })
    assert.equal(result.valid, false)
    assert.ok(result.errors.some(e => e.includes('HTTPS')))
  } finally {
    process.env.NODE_ENV = originalNodeEnv
    process.env.REPLIT_DEPLOYMENT = originalReplit
  }
})

test('validateStorageConfig allows HTTP outside production and Replit', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalReplit = process.env.REPLIT_DEPLOYMENT
  process.env.NODE_ENV = 'development'
  delete process.env.REPLIT_DEPLOYMENT
  try {
    const result = validateStorageConfig({ ...r2Config, endpoint: 'http://localhost:9000' })
    assert.equal(result.valid, true)
  } finally {
    process.env.NODE_ENV = originalNodeEnv
    process.env.REPLIT_DEPLOYMENT = originalReplit
  }
})

test('validateStorageConfig requires endpoint for R2', () => {
  const result = validateStorageConfig({ ...r2Config, endpoint: undefined })
  assert.equal(result.valid, false)
  assert.ok(result.errors.some(e => e.includes('Endpoint is required')))
})

test('validateStorageConfig requires credentials for R2', () => {
  const noKey = validateStorageConfig({ ...r2Config, accessKeyId: undefined })
  assert.equal(noKey.valid, false)
  assert.ok(noKey.errors.some(e => e.includes('Access key ID is required')))

  const noSecret = validateStorageConfig({ ...r2Config, secretAccessKey: undefined })
  assert.equal(noSecret.valid, false)
  assert.ok(noSecret.errors.some(e => e.includes('Secret access key is required')))
})

test('validateStorageConfig does not require credentials for S3', () => {
  const result = validateStorageConfig(s3Config)
  assert.equal(result.valid, true)
})

test('createS3Client returns injected client', () => {
  const injected = { send: async () => ({}) }
  const client = createS3Client(r2Config, injected)
  assert.strictEqual(client, injected)
})

test('headObject returns observed for successful HEAD', async () => {
  const client = mockClient([{
    ContentLength: 1024,
    ContentType: 'image/png',
    LastModified: new Date('2026-01-01T00:00:00Z'),
    ETag: '"abc123"',
  }])
  const result = await headObject(client, { key: 'test.png' }, r2Config)
  assert.equal(result.availability, 'observed')
  assert.equal(result.readback, 'observed')
  assert.equal(result.evidence, 'provider_readback')
  assert.equal(result.byteLength, 1024)
  assert.equal(result.contentType, 'image/png')
  assert.equal(result.lastModified, '2026-01-01T00:00:00.000Z')
  assert.equal(result.etag, '"abc123"')
})

test('headObject returns unavailable for 404', async () => {
  const client = mockClient([notFoundError()])
  const result = await headObject(client, { key: 'missing.png' }, r2Config)
  assert.equal(result.availability, 'unavailable')
  assert.equal(result.readback, 'failed')
  assert.equal(result.error, 'Object not found.')
})

test('headObject keeps availability unobserved for 403', async () => {
  const client = mockClient([forbiddenError()])
  const result = await headObject(client, { key: 'denied.png' }, r2Config)
  assert.equal(result.availability, 'manifest_only')
  assert.equal(result.readback, 'failed')
  assert.equal(result.error, 'Access denied.')
})

test('headObject returns generic network failures without observed evidence', async () => {
  const timeoutClient = mockClient([timeoutError()])
  const timeoutResult = await headObject(timeoutClient, { key: 'error.png' }, r2Config)
  assert.equal(timeoutResult.availability, 'manifest_only')
  assert.equal(timeoutResult.readback, 'failed')
  assert.equal(timeoutResult.error, 'Network or transport failure.')
  assert.equal(timeoutResult.evidence, 'persisted_declaration')

  const networkClient = mockClient([networkError()])
  const networkResult = await headObject(networkClient, { key: 'error.png' }, r2Config)
  assert.equal(networkResult.error, 'Network or transport failure.')
  assert.equal(networkResult.evidence, 'persisted_declaration')
})

test('headObject returns generic failures without observed evidence', async () => {
  const client = mockClient([genericError()])
  const result = await headObject(client, { key: 'error.png' }, r2Config)
  assert.equal(result.availability, 'manifest_only')
  assert.equal(result.readback, 'failed')
  assert.equal(result.error, 'Storage request failed.')
  assert.equal(result.evidence, 'persisted_declaration')
})

test('headObject does not leak raw error messages', async () => {
  const err = new Error('super secret internal detail')
  err.name = 'InternalError'
  const client = mockClient([err])
  const result = await headObject(client, { key: 'error.png' }, r2Config)
  assert.notEqual(result.error, 'super secret internal detail')
  assert.equal(result.error, 'Storage request failed.')
})

test('headObject returns failed when bucket or key is missing', async () => {
  const client = mockClient([])
  const noKey = await headObject(client, { key: '' }, r2Config)
  assert.equal(noKey.readback, 'failed')
  assert.ok(noKey.error.includes('required'))

  const noBucket = await headObject(client, { key: 'file.png', bucket: '' }, r2Config)
  assert.equal(noBucket.readback, 'failed')
})

test('headObject uses descriptor bucket over config bucket', async () => {
  let capturedBucket = null
  const client = {
    send: async (command) => {
      capturedBucket = command.input.Bucket
      return { ContentLength: 100 }
    },
  }
  await headObject(client, { key: 'file.png', bucket: 'override-bucket' }, r2Config)
  assert.equal(capturedBucket, 'override-bucket')
})

test('readbackManifest delegates to headObject and matches declared byteLength', async () => {
  const client = mockClient([{ ContentLength: 1024 }])
  const result = await readbackManifest(client, { key: 'file.png' }, r2Config, 1024)
  assert.equal(result.readback, 'observed')
})

test('readbackManifest reports mismatch on byteLength difference', async () => {
  const client = mockClient([{ ContentLength: 1024 }])
  const result = await readbackManifest(client, { key: 'file.png' }, r2Config, 2048)
  assert.equal(result.readback, 'mismatch')
  assert.equal(result.error, 'Byte length mismatch.')
})

test('readbackManifest passes through failed headObject result', async () => {
  const client = mockClient([notFoundError()])
  const result = await readbackManifest(client, { key: 'missing.png' }, r2Config, 1024)
  assert.equal(result.readback, 'failed')
  assert.equal(result.availability, 'unavailable')
})

test('readbackManifest does not compare checksums', async () => {
  const client = mockClient([{ ContentLength: 1024, ETag: '"etag-a"' }])
  const result = await readbackManifest(client, { key: 'file.png' }, r2Config, 1024)
  assert.equal(result.readback, 'observed')
})

test('isProduction reflects NODE_ENV and REPLIT_DEPLOYMENT', () => {
  const originalNodeEnv = process.env.NODE_ENV
  const originalReplit = process.env.REPLIT_DEPLOYMENT

  process.env.NODE_ENV = 'production'
  delete process.env.REPLIT_DEPLOYMENT
  assert.equal(isProduction(), true)

  process.env.NODE_ENV = 'development'
  process.env.REPLIT_DEPLOYMENT = '1'
  assert.equal(isProduction(), true)

  process.env.NODE_ENV = 'development'
  delete process.env.REPLIT_DEPLOYMENT
  assert.equal(isProduction(), false)

  process.env.NODE_ENV = originalNodeEnv
  process.env.REPLIT_DEPLOYMENT = originalReplit
})
