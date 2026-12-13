// The historical buildx publication lane is retired in this environment.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const root = new URL('..', import.meta.url).pathname
const pipeline = readFileSync(new URL('../bitbucket-pipelines.yml', import.meta.url), 'utf8')
test('Bitbucket pipeline is custom-only and contains no deploy or registry publication', () => {
  const parsed = spawnSync('python3', ['-c', 'import json,yaml; print(json.dumps(yaml.safe_load(open("bitbucket-pipelines.yml", encoding="utf-8"))))'], { cwd: root, encoding: 'utf8' })
  assert.equal(parsed.status, 0, parsed.stderr)
  const data = JSON.parse(parsed.stdout)
  assert.deepEqual(Object.keys(data.pipelines), ['custom'])
  assert.deepEqual(Object.keys(data.pipelines.custom), ['verified-private-mirror'])
  assert.doesNotMatch(pipeline, /--push|docker login|deployment:|tools\/deploy|publish-packages|buildx-cloud|CLOUD_BUILDER_NAME|DOCKER_ACCESS_TOKEN/)
})
test('every CI step gates the exact private mapping and keeps checks non-production', () => {
  assert.equal((pipeline.match(/node tools\/mirror\/assert-bitbucket-runner\.mjs/g) ?? []).length, 2)
  for (const contract of ['SMOKE_EXPECTED_SHA', 'pnpm@9.15.9', 'install --frozen-lockfile --ignore-scripts', 'tests/mirror*.mjs', 'tests/domain-activation-review.test.mjs', 'tests/docker-runtime-smoke.mjs', 'test-results/docker-smoke/**']) assert(pipeline.includes(contract))
  assert.match(pipeline, /services: \[docker\]/)
  assert.doesNotMatch(pipeline, /GITHUB_TOKEN|BITBUCKET_MIRROR_WRITE_TOKEN|GITHUB_SOURCE_READ_TOKEN|NETLIFY|CLOUDFLARE|AWS_/)
})
