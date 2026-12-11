import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const main = readFileSync(join(root, 'infra/gcp/main.tf'), 'utf8')
const variables = readFileSync(join(root, 'infra/gcp/variables.tf'), 'utf8')
const readme = readFileSync(join(root, 'infra/gcp/README.md'), 'utf8')
const requiredFiles = ['main.tf', 'variables.tf', 'outputs.tf', 'README.md']
for (const file of requiredFiles) {
  if (!existsSync(join(root, 'infra/gcp', file))) {
    throw new Error(`Missing Google Cloud foundation file: ${file}`)
  }
}
for (const forbidden of [
  'google_service_account_key',
  'google_secret_manager_secret_version',
  'secret_string',
  'roles/owner',
  'roles/editor',
  'password',
  'private_key',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'allow_unauthenticated = true',
]) {
  if (main.includes(forbidden) || variables.includes(forbidden) || readme.includes(forbidden)) {
    throw new Error(`Unsafe Google Cloud declaration: ${forbidden}`)
  }
}
for (const required of [
  'google_artifact_registry_repository',
  'google_service_account.runtime',
  'google_service_account.deployer',
  'google_iam_workload_identity_pool',
  'google_iam_workload_identity_pool_provider',
  'google_secret_manager_secret',
  'roles/run.invoker',
  'roles/artifactregistry.writer',
  'roles/cloudbuild.builds.editor',
  'roles/iam.workloadIdentityUser',
  'pipelines-config/identity/oidc',
]) {
  if (!main.includes(required)) throw new Error(`Missing Google Cloud foundation contract: ${required}`)
}
if (!variables.includes('default     = {}')) throw new Error('Cloud Run services must be optional and empty by default')
if (!variables.includes('default     = false')) throw new Error('Anonymous Cloud Run access must be disabled by default')
if (main.includes('secret_key_ref') === false) throw new Error('Optional Cloud Run services must use secret references, not secret values')
console.log(JSON.stringify({ state: 'validated', cloudRunServicesOptional: true, anonymousAccess: false, secretValues: false, serviceAccountKeys: false, deploymentExecuted: false }))
