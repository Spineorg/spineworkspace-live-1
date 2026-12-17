import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = new URL('..', import.meta.url).pathname
const config = readFileSync(join(root, '.kimi-code/config.toml'), 'utf8')
const compose = readFileSync(join(root, '.cursor/docker-compose.yml'), 'utf8')
const dockerfile = readFileSync(join(root, '.cursor/Dockerfile'), 'utf8')
const guide = readFileSync(join(root, 'docs/KIMI_CODE_CLOUD.md'), 'utf8')

test('Kimi cursor-dev is an explicit Docker environment with an absolute target working directory', (t) => {
  const parsed = spawnSync('python3', ['-c', 'import tomllib; tomllib.loads(open(".kimi-code/config.toml", encoding="utf-8").read())'], { cwd: root, encoding: 'utf8' })
  if (parsed.status !== 0 && /No module named 'tomllib'/.test(parsed.stderr || '')) {
    t.diagnostic('python3 lacks tomllib; TOML parse check runs on CI Python 3.12')
  } else {
    assert.equal(parsed.status, 0, parsed.stderr)
  }
  assert(config.includes('[environments.cursor-dev]'))
  assert(config.includes('type = "docker"'))
  assert(config.includes('container = "spineworkspace-cursor-agent"'))
  assert(config.includes('defaultCwd = "/app"'))
  assert(config.includes('remoteBin = "/usr/local/bin/kimi"'))
  assert(!config.includes('[environments]'))
})

test('Cursor agent profile builds and names the Kimi executor container', () => {
  assert(compose.includes('container_name: spineworkspace-cursor-agent'))
  assert(compose.includes('profiles: ["agent"]'))
  assert(compose.includes('dockerfile: .cursor/Dockerfile'))
  assert(compose.includes('KIMI_CODE_HOME: /home/node/.kimi-code'))
  assert(dockerfile.includes('@moonshot-ai/kimi-code@2.10.1'))
  assert(!dockerfile.includes('GITHUB_TOKEN'))
})

test('Kimi setup documents explicit environment startup and executor verification', () => {
  assert(guide.includes('kimi --environment cursor-dev'))
  assert(guide.includes('/usr/local/bin/kimi --version'))
  assert(guide.includes('https://www.kimi.com/code/docs/en/kimi-code-cli/guides/remote-environment.html'))
  assert(guide.includes('https://www.kimi.com/code/docs/en/kimi-code-cli/guides/remote-control.html'))
  assert(guide.includes('No image build or executor verification has been performed'))
})

test('Kimi configuration and Compose remain free of embedded credentials', () => {
  for (const source of [config, compose, dockerfile]) {
    assert(!source.includes('RAZORPAY_KEY_SECRET'))
    assert(!source.includes('GITHUB_TOKEN'))
    assert(!source.includes('OPENAI_API_KEY'))
    assert(!source.includes('ANTHROPIC_API_KEY'))
  }
})
