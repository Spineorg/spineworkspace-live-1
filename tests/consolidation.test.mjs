import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const root = new URL('..', import.meta.url).pathname
const read = path => readFileSync(join(root, path), 'utf8')

test('Platform keeps the embedded Workbench and the portable Workbench stays standalone', () => {
  const implementation = read('apps/platform/src/workbench/WorkbenchApp.tsx')
  const portable = read('packages/workbench-ui/src/App.tsx')
  assert(implementation.includes('export function WorkbenchApp'))
  assert(portable.includes('export default function App'))
  assert(!portable.includes('apps/platform/src/workbench/WorkbenchApp'))
  assert(portable.includes("@contracts/organization-memory"))
  assert(existsSync(join(root, 'apps/platform/src/workbench/CustomerZeroWorkspace.tsx')))
  assert(existsSync(join(root, 'packages/workbench-ui/src/CustomerZeroWorkspace.tsx')))
})

test('Platform owns the Service Management implementation and the standalone app stays a thin wrapper', () => {
  const implementation = read('apps/platform/src/service-management/App.tsx')
  const wrapper = read('packages/service-management-ui/src/App.tsx')
  assert(implementation.includes('export function App('))
  assert(wrapper.includes("../../../apps/platform/src/service-management/App"))
  assert(!wrapper.includes('function App('))
  assert(read('apps/platform/src/App.tsx').includes("import('./service-management/PlatformServiceManagement')"))
  // The Console's earlier page was ported into these screens and retired; one owner per surface.
  for (const retired of ['ServiceManagementPage.tsx', 'CloudflarePanel.tsx', 'ModelDelegationPanel.tsx']) {
    assert(!existsSync(join(root, 'apps/platform/src/flow', retired)), `${retired} must not return`)
  }
})

test('Platform and Marketing consume one dashboard data source and public artifacts', () => {
  const shared = read('apps/platform/src/work-dashboard/data.ts')
  const marketing = read('apps/marketing/src/data/dashboard.ts')
  assert(shared.includes('83bdd71045cd5136ba5711f166368efe2231240c'))
  assert(shared.includes('8b24aecd525b4118d5c67784c9d62d18eb576b98'))
  assert(!shared.includes('new Date().toISOString()'))
  assert(marketing.includes('work-dashboard/data'))
  for (const app of ['platform', 'marketing']) {
    assert(existsSync(join(root, `apps/${app}/public/artifacts/SpineWorkspace Business Marketing and GTM Plan 2027.docx`)))
  }
})

test('Python agent is repository-relative, registered, and free of environment files', () => {
  const tools = read('services/spine-guide/app/tools.py')
  assert(tools.includes('SPINE_REPOSITORY_ROOT'))
  assert(!tools.includes('/mnt/agents/output/'))
  assert(existsSync(join(root, 'services/spine-guide/service.json')))
  assert(!existsSync(join(root, 'services/spine-guide/.env')))
  assert(read('contracts/service-management.ts').includes("'spine-guide'"))
})

test('Kimi host connector is published with independent readback evidence and unchanged public MCP scope', () => {
  const connector = JSON.parse(read('config/hosts/kimi-connector.json'))
  assert.equal(connector.state, 'observed')
  assert.equal(connector.publicMcpContract.toolCount, 29)
  assert.equal(connector.publicMcpContract.changed, false)
  assert.equal(connector.verification.readback, 'matched')
  assert.equal(connector.verification.workbenchState, 'pending_governed_review')
  assert.equal(connector.verification.canonicalWrite, 'not_permitted')
  assert(connector.capabilities.some(item => item.provider === 'github' && item.state === 'host_connected'))
})

test('Google Cloud has one modular source root and one architecture decision record', () => {
  assert(existsSync(join(root, 'infra/gcp/terraform/main.tf')))
  assert(existsSync(join(root, 'infra/gcp/tests/check-foundation.mjs')))
  assert(existsSync(join(root, 'docs/canonical/adr/ADR-2026-12-11-01-google-cloud-execution-runtime.md')))
  assert(!existsSync(join(root, 'infra/gcp/main.tf')))
  assert(read('.gitignore').includes('gcp-credential-config.json'))
})
