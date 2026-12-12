import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const gcpRoot = join(root, 'infra/gcp')
const terraformRoot = join(gcpRoot, 'terraform')

const requiredTerraformFiles = ['main.tf', 'variables.tf', 'outputs.tf', 'versions.tf', 'cloud_run.tf', 'iam.tf']
const requiredFiles = ['README.md', ...requiredTerraformFiles.map(f => `terraform/${f}`)]

for (const file of requiredFiles) {
  if (!existsSync(join(gcpRoot, file))) {
    throw new Error(`Missing Google Cloud foundation file: ${file}`)
  }
}

const terraformFiles = readdirSync(terraformRoot)
  .filter(name => name.endsWith('.tf'))
  .sort()

const allTerraform = terraformFiles
  .map(name => readFileSync(join(terraformRoot, name), 'utf8'))
  .join('\n')

const variables = readFileSync(join(terraformRoot, 'variables.tf'), 'utf8')
const readme = readFileSync(join(gcpRoot, 'README.md'), 'utf8')
const allSource = [allTerraform, readme].join('\n')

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
  if (allSource.includes(forbidden)) {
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
  'roles/iam.workloadIdentityUser',
  'pipelines-config/identity/oidc',
]) {
  if (!allTerraform.includes(required)) throw new Error(`Missing Google Cloud foundation contract: ${required}`)
}

if (!/variable "services"[\s\S]*?default\s*=\s*\{\}/.test(variables)) throw new Error('Cloud Run services must be optional and empty by default')
if (!variables.includes('invoker_members    = optional(set(string), [])')) throw new Error('Cloud Run invoker members must default to empty set')
if (/allUsers|allAuthenticatedUsers/.test(allTerraform)) throw new Error('Anonymous or broad authenticated invocation is forbidden')
if (allTerraform.includes('secret_key_ref') === false) throw new Error('Optional Cloud Run services must use secret references, not secret values')

console.log(JSON.stringify({ state: 'validated', cloudRunServicesOptional: true, anonymousAccess: false, secretValues: false, serviceAccountKeys: false, deploymentExecuted: false }))
