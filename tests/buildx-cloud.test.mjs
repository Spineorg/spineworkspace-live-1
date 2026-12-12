import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = new URL('..', import.meta.url).pathname
const script = readFileSync(join(root, '.cursor/cloud-build.sh'), 'utf8')
const guide = readFileSync(join(root, 'docs/KIMI_CODE_CLOUD.md'), 'utf8')

test('cloud build script creates the named cloud builder only when missing', () => {
  const syntax = spawnSync('bash', ['-n', '.cursor/cloud-build.sh'], { cwd: root, encoding: 'utf8' })
  assert.equal(syntax.status, 0, syntax.stderr)
  assert(script.includes('docker buildx create --driver cloud "$DRIVER_SPEC"'))
  assert(script.includes('cloud-spineinnovtech-spinebuild'))
  assert(script.includes('docker buildx inspect "$BUILDER_NAME"'))
  assert(script.includes('--file .cursor/Dockerfile'))
})

test('cloud build has no registry push or local runtime side effect by default', () => {
  assert(script.includes('SPINE_BUILDX_PUSH:-0'))
  assert(!script.includes('--load'))
  assert(!script.includes('docker compose'))
  assert(!script.includes('docker run'))
  assert(guide.includes('does not provide a persistent runtime'))
  assert(guide.includes('no cloud build was executed or claimed'))
})

test('cloud runtime uses SSH and keeps Mac approval and credential boundaries', () => {
  assert(guide.includes('[environments.cursor-cloud]'))
  assert(guide.includes('type = "ssh"'))
  assert(guide.includes('kimi --environment cursor-cloud'))
  assert(guide.includes('~/.ssh/config'))
  assert(guide.includes('Do not use `kimi rc` on the Mac unless'))
  assert(!guide.includes('BEGIN OPENSSH PRIVATE KEY'))
})
