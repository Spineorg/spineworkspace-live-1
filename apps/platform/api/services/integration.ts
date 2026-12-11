import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { getPlatformIntegrationManifest } from '../../../../contracts/platform-integration'

function registryModuleCount() {
  const candidates = [process.env.SPINE_MONOREPO_ROOT, process.cwd(), resolve(process.cwd(), '../..'), '/app'].filter(Boolean) as string[]
  const root = candidates.find(candidate => existsSync(resolve(candidate, 'apps/platform/src/flow/data.ts')))
  if (!root) return null
  const source = readFileSync(resolve(root, 'apps/platform/src/flow/data.ts'), 'utf8')
  return (source.match(/module\('/g) || []).length
}

export function integrationManifest(scope: { tenantId: string; workspaceId: string }) {
  return {
    ...getPlatformIntegrationManifest(),
    scope,
    inventory: {
      frontendApplications: 3,
      microservices: 8,
      sharedPackages: 10,
      modules: registryModuleCount(),
    },
    evidencePolicy: {
      declaredIsNotObserved: true,
      previewIsNotProduction: true,
      approvalIsNotExecution: true,
      executionIsNotReadback: true,
      readbackIsNotReconciliation: true,
    },
  }
}
