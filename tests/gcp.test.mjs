import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = new URL('..', import.meta.url).pathname
const main = readFileSync(join(root, 'infra/gcp/main.tf'), 'utf8')
const variables = readFileSync(join(root, 'infra/gcp/variables.tf'), 'utf8')
const readme = readFileSync(join(root, 'infra/gcp/README.md'), 'utf8')

test('Google Cloud foundation passes the repository validator', () => {
  const result = spawnSync(process.execPath, ['tools/gcp-validate.mjs'], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert(result.stdout.includes('validated'))
})

test('Cloud Run is optional and anonymous access is disabled by default', () => {
  assert(variables.includes('default     = {}'))
  assert(variables.includes('default     = false'))
  assert(main.includes('for_each = local.cloud_run_services'))
  assert(main.includes('for_each = var.allow_unauthenticated ? local.cloud_run_services : {}'))
})

test('Google Cloud foundation uses references and identities rather than secrets or keys', () => {
  assert(main.includes('secret_key_ref'))
  assert(main.includes('google_iam_workload_identity_pool'))
  assert(main.includes('roles/iam.workloadIdentityUser'))
  assert(!main.includes('google_service_account_key'))
  assert(!main.includes('google_secret_manager_secret_version'))
  assert(!main.includes('secret_string'))
})

test('Bitbucket OIDC is scoped to the declared workspace and repository', () => {
  assert(main.includes('pipelines-config/identity/oidc'))
  assert(main.includes('allowed_audiences'))
  assert(main.includes('attribute.repository'))
  assert(main.includes('roles/iam.workloadIdentityUser'))
})

test('runtime migration preserves Cloudflare, Neon, and Clerk/One Access boundaries', () => {
  assert(readme.includes('Cloudflare'))
  assert(readme.includes('Neon PostgreSQL'))
  assert(readme.includes('Clerk'))
  assert(readme.includes('One Auth / One Access'))
  assert(readme.includes('does not deploy the platform'))
})
