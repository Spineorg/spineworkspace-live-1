import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

const root = new URL('..', import.meta.url).pathname
const terraformRoot = join(root, 'infra/gcp/terraform')
const readme = readFileSync(join(root, 'infra/gcp/README.md'), 'utf8')

const terraformFiles = readdirSync(terraformRoot)
  .filter(name => name.endsWith('.tf'))
  .sort()

const allTerraform = terraformFiles
  .map(name => readFileSync(join(terraformRoot, name), 'utf8'))
  .join('\n')

const variables = readFileSync(join(terraformRoot, 'variables.tf'), 'utf8')

test('Google Cloud foundation passes the repository validator', () => {
  const result = spawnSync(process.execPath, ['tools/gcp-validate.mjs'], { cwd: root, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert(result.stdout.includes('validated'))
})

test('Terraform root is split into reviewable modular files', () => {
  assert(terraformFiles.length >= 5, `Expected at least 5 .tf files, found ${terraformFiles.length}`)
  assert(terraformFiles.includes('main.tf'))
  assert(terraformFiles.includes('variables.tf'))
  assert(terraformFiles.includes('outputs.tf'))
  assert(terraformFiles.includes('versions.tf'))
  assert(terraformFiles.includes('cloud_run.tf'))
  assert(terraformFiles.includes('iam.tf'))
})

test('Cloud Run is optional and anonymous access is disabled by default', () => {
  assert(/variable "services"[\s\S]*?default\s*=\s*\{\}/.test(variables))
  assert(variables.includes('invoker_members    = optional(set(string), [])'))
  assert(!/allUsers|allAuthenticatedUsers/.test(allTerraform))
  assert(allTerraform.includes('for_each = var.services'))
})

test('Google Cloud foundation uses references and identities rather than secrets or keys', () => {
  assert(allTerraform.includes('secret_key_ref'))
  assert(allTerraform.includes('google_iam_workload_identity_pool'))
  assert(allTerraform.includes('roles/iam.workloadIdentityUser'))
  assert(!allTerraform.includes('google_service_account_key'))
  assert(!allTerraform.includes('google_secret_manager_secret_version'))
  assert(!allTerraform.includes('secret_string'))
})

test('Bitbucket OIDC is scoped to the declared workspace and repository', () => {
  assert(allTerraform.includes('pipelines-config/identity/oidc'))
  assert(allTerraform.includes('allowed_audiences'))
  assert(allTerraform.includes('attribute.repository_uuid'))
  assert(allTerraform.includes('roles/iam.workloadIdentityUser'))
})

test('runtime migration preserves Cloudflare, Neon, and Clerk/One Access boundaries', () => {
  assert(readme.includes('Cloudflare'))
  assert(readme.includes('Neon PostgreSQL'))
  assert(readme.includes('Clerk'))
  assert(readme.includes('One Auth / One Access'))
  assert(readme.includes('does not deploy the platform'))
})

test('13 December 2026 decisions supersede Google-Cloud-primary and Bitbucket authority', () => {
  const adr = readFileSync(join(root, 'docs/canonical/adr/ADR-2026-12-13-01-cloudflare-first-runtime-github-authority.md'), 'utf8')
  assert(adr.includes('Cloudflare is the primary target runtime'))
  assert(adr.includes('GitHub is the only release authority'))
  const register = JSON.parse(readFileSync(join(root, 'config/architecture/decision-register.json'), 'utf8'))
  const hybrid = register.decisions.find(decision => decision.id === 'hybrid-runtime-allocation')
  assert.equal(hybrid.status, 'superseded')
  assert.equal(hybrid.supersededBy, 'cloudflare-first-runtime')
  for (const id of ['cloudflare-first-runtime', 'traceable-worker-deploys', 'data-plane-split']) {
    assert(register.decisions.some(decision => decision.id === id && decision.status === 'accepted'), id)
  }
  assert.equal(register.decisions.find(decision => decision.id === 'github-release-authority')?.supersededBy, 'traceable-worker-deploys')
  const previousTopology = register.decisions.find(decision => decision.id === 'three-application-topology')
  assert.equal(previousTopology.status, 'superseded')
  assert.equal(previousTopology.supersededBy, 'marketing-platform-workspace-journey')
  assert(register.decisions.some(decision => decision.id === 'marketing-platform-workspace-journey' && decision.status === 'accepted'))
})
