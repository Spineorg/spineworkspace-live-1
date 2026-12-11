import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = new URL('..', import.meta.url).pathname
const pipeline = readFileSync(join(root, 'bitbucket-pipelines.yml'), 'utf8')

test('Buildx Cloud publication is manual, multi-platform and uses docker:cli', () => {
  const parsed = spawnSync('python3', ['-c', 'import yaml; yaml.safe_load(open("bitbucket-pipelines.yml", encoding="utf-8"))'], { cwd: root, encoding: 'utf8' })
  assert.equal(parsed.status, 0, parsed.stderr)
  assert(pipeline.includes('buildx-cloud:'))
  assert(pipeline.includes('image: docker:cli'))
  assert(pipeline.includes('trigger: manual'))
  assert(pipeline.includes('services:\n            - docker'))
  assert(pipeline.includes('--platform linux/amd64,linux/arm64'))
  assert(pipeline.includes('--push --tag "$IMAGE_NAME" .'))
})

test('builder creation is idempotent and registry authentication stays on stdin', () => {
  assert(pipeline.includes('echo "$DOCKER_ACCESS_TOKEN" | docker login --username "$DOCKER_ACCOUNT" --password-stdin'))
  assert(pipeline.includes('BUILDER_NAME="cloud-${DOCKER_ACCOUNT}-${CLOUD_BUILDER_NAME}"'))
  assert(pipeline.includes('if ! docker buildx inspect "$BUILDER_NAME"'))
  assert(pipeline.includes('else docker buildx use "$BUILDER_NAME"'))
  assert(!pipeline.includes('docker login --password '))
  assert(!pipeline.includes('x-access-token'))
})

test('publication variables are required and image naming supports a registry override', () => {
  for (const name of ['DOCKER_ACCOUNT', 'CLOUD_BUILDER_NAME', 'DOCKER_ACCESS_TOKEN', 'BITBUCKET_REPO_SLUG']) {
    assert(pipeline.includes(`${name} is required`))
  }
  assert(pipeline.includes('IMAGE_NAME="${DOCKER_IMAGE_NAME:-$BITBUCKET_REPO_SLUG}"'))
  assert(pipeline.includes('Manual trigger is the registry publication approval'))
})
