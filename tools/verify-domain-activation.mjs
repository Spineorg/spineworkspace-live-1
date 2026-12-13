#!/usr/bin/env node
/** Review evidence only; never a runtime registry, generator input or grant. */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { tsImport } from 'tsx/esm/api'

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const artifact = 'docs/evidence/2026-12-13/domain-activation-crosswalk.json'
const owners = {
  packages: 'packages/workbenches/src/index.ts', apps: 'packages/workbench-config/src/domain-apps.ts',
  identities: 'packages/workbench-config/src/domain-identity.ts',
  projections: 'packages/workbench-config/src/projection-registry/registry.ts',
  roles: 'contracts/role-domains.ts', ontology: 'packages/spine-schema/src/business-domain-coverage.ts',
  legacy: 'packages/spine-schema/src/workbenches.ts', generated: 'packages/spine-schema/src/generated/workbench-schema.ts',
  workbook: 'packages/workbench-config/src/workbook-view-catalog.ts', agents: 'packages/agents/src/registry.ts',
  agentPolicy: 'packages/workbench-config/src/agent-activation-policy.ts',
  entries: 'packages/workbench-config/src/solution-entry-contract.ts', catalog: 'packages/capability/src/catalog.ts',
}
const sorted = values => [...values].sort()
const issue = (code, subject, details = {}) => ({ code, subject, ...details })
const rank = { allowed: 0, approval_required: 1, denied: 2 }

/** Check local references without inventing provider/agent/ontology equivalence. */
export function reviewDefinition(definition) {
  const issues = []
  const views = new Set(definition.views.map(view => view.id))
  const entities = new Set(definition.entities.map(entity => entity.type))
  const capabilities = new Map(definition.capabilities.map(capability => [capability.id, capability]))
  for (const role of definition.roles) for (const view of role.defaultViews) {
    if (!views.has(view)) issues.push(issue('unknown_default_view', role.roleId, { reference: view }))
  }
  for (const view of definition.views) {
    if (!entities.has(view.entity)) issues.push(issue('unknown_local_view_entity', view.id, { reference: view.entity }))
    for (const reference of view.requiredCapabilities ?? []) {
      if (!capabilities.has(reference)) issues.push(issue('unknown_local_view_capability', view.id, { reference }))
    }
  }
  for (const workflow of definition.workflows) {
    const capability = capabilities.get(workflow.capabilityRef)
    if (!capability) issues.push(issue('unknown_workflow_capability', workflow.id, { reference: workflow.capabilityRef ?? null }))
    else if (!Object.hasOwn(rank, workflow.governancePolicy) || !Object.hasOwn(rank, capability.governancePolicy)) issues.push(issue('unknown_approval_policy', workflow.id))
    else if (rank[workflow.governancePolicy] < rank[capability.governancePolicy]) issues.push(issue('approval_weakening', workflow.id,
      { capability: capability.id, workflowPolicy: workflow.governancePolicy, capabilityPolicy: capability.governancePolicy }))
    issues.push(issue('executable_binding_unverified', workflow.id, { reference: workflow.executableBindingRef ?? null }))
  }
  return issues
}

export async function loadCanonicalInputs() {
  const modules = {}
  for (const [name, path] of Object.entries(owners)) modules[name] = await tsImport(pathToFileURL(join(root, path)).href, import.meta.url)
  const definitions = {}
  for (const id of modules.packages.WORKBENCH_DOMAINS) {
    const exports = await tsImport(pathToFileURL(join(root, `packages/workbenches/src/${id}/index.ts`)).href, import.meta.url)
    const matches = Object.values(exports).filter(value => value?.manifest && Array.isArray(value.views) && Array.isArray(value.workflows))
    if (matches.length !== 1) throw new Error(`ambiguous_workbench_definition:${id}`)
    definitions[id] = matches[0]
  }
  return { modules, definitions }
}

function renderer(view) {
  // Check @/ only in the consolidated applications. Historic declarations and
  // matching file names do not prove a renderer export or runtime activation.
  const candidates = view.importPath.startsWith('@/')
    ? ['apps/platform/src', 'packages/workbench-ui/src'].flatMap(base => ['.tsx', '.ts', '/index.tsx', '/index.ts'].map(ext => `${base}/${view.importPath.slice(2)}${ext}`)) : []
  return { componentRef: view.componentRef, componentExport: view.componentExport, importPath: view.importPath,
    existingSourceCandidates: candidates.filter(path => existsSync(join(root, path))), status: 'declarative_reference_only', runtimeExportVerified: false }
}
function evidencePaths() {
  const paths = new Set([...Object.values(owners), 'packages/workbenches/package.json',
    'packages/workbench-config/src/domain-apps.test.ts', 'apps/platform/src/workbench/data.ts', 'apps/platform/src/workbench/WorkbenchApp.tsx'])
  const walk = directory => {
    for (const entry of readdirSync(join(root, directory), { withFileTypes: true })) {
      const path = `${directory}/${entry.name}`
      if (entry.isDirectory()) walk(path)
      else if (entry.name.endsWith('.ts')) paths.add(path)
    }
  }
  walk('packages/workbenches/src')
  return sorted(paths).map(path => ({ path, sha256: createHash('sha256').update(readFileSync(join(root, path))).digest('hex') }))
}

export function buildCrosswalk({ modules: m, definitions }) {
  const apps = m.apps.DOMAIN_APPS, registry = m.projections.PROJECTION_REGISTRY, enumeration = m.projections.getAllProjectionIds()
  const legacyIds = m.legacy.WORKBENCH_DEFINITIONS.map(item => item.workbench), generatedIds = m.generated.ROLE_WORKBENCH_IDS
  const runtimeAgents = m.agents.agentRegistry, runtimeAgentIds = new Set(runtimeAgents.map(agent => agent.id))
  const semanticIds = new Set(m.catalog.SEMANTIC_CAPABILITIES.map(capability => capability.id))
  const toolIds = new Set(m.catalog.TOOL_CAPABILITIES.map(capability => capability.id))
  const packages = m.packages.WORKBENCH_DOMAINS.map(id => {
    const definition = definitions[id], owner = apps.find(app => app.domainPackages.includes(id))
    const shared = m.apps.SHARED_FRAMEWORK_DOMAIN_PACKAGES.includes(id), roleView = m.roles.domainViews[id]
    const roles = Object.entries(m.roles.roleDomains).filter(([, ids]) => ids.includes(id)).map(([role]) => role)
    const declaredAgents = Object.entries(m.agentPolicy.DOMAIN_AGENT_DOMAINS).filter(([, domain]) => domain === id).map(([agent]) => agent)
    const issues = reviewDefinition(definition)
    if (!roleView) issues.push(issue('role_exposure_unresolved', id))
    issues.push(issue('package_renderer_binding_unverified', id), issue('runtime_agent_binding_unverified', id, { declaredAgents }))
    const capabilities = definition.capabilities.map(capability => ({ id: capability.id, policy: capability.governancePolicy,
      providerBinding: capability.providerBinding ?? null, exactSemanticCatalogMatch: semanticIds.has(capability.id),
      providerReferenceCatalogMatch: capability.providerBinding ? semanticIds.has(capability.providerBinding) || toolIds.has(capability.providerBinding) : false,
      runtimeAuthorization: 'not_established_by_catalog_match' }))
    for (const capability of capabilities) if (!capability.exactSemanticCatalogMatch || !capability.providerReferenceCatalogMatch) {
      issues.push(issue('capability_binding_unverified', capability.id, { providerBinding: capability.providerBinding }))
    }
    return {
      id, source: `packages/workbenches/src/${id}/index.ts`, acceptance: 'review_only_declarative', activationPermitted: false,
      owner: owner ? { kind: 'domain_app', id: owner.id, ontologyKey: owner.ontologyDomain, ...m.identities.DOMAIN_IDENTITIES[owner.id] }
        : { kind: shared ? 'shared_framework' : 'unknown', id: null, ontologyKey: null },
      manifest: { id: definition.manifest.id, departmentKey: definition.manifest.canonicalDepartmentKey, internal: Boolean(definition.manifest.internal) },
      projections: { ownerKeys: owner?.projections ?? (shared ? m.apps.SHARED_FRAMEWORK_PROJECTIONS : []),
        matchBasis: 'owner_keys_are_group_ownership_not_per_package_mapping',
        exactManifestKey: registry[definition.manifest.id] ? definition.manifest.id : null,
        exactManifestObjectId: registry[definition.manifest.id]?.id ?? null, packageReferenceResolverResult: m.identities.resolveDomainApp(id)?.id ?? null },
      roleExposure: { domainViewId: roleView ? id : null, roles, viewTitles: roleView?.map(view => view.title) ?? [],
        status: roleView ? 'existing_fixture_declaration_not_authority' : 'unresolved_inactive' },
      otherWorkbenchIds: { matchBasis: 'exact_identifier_only_not_semantic_equivalence', legacy: legacyIds.includes(id) ? id : null,
        spreadsheetGenerated: generatedIds.includes(id) ? id : null, missingMatchMeaning: 'unknown_mapping_not_absence_of_related_concept' },
      entities: definition.entities.map(entity => entity.type), roles: definition.roles.map(role => ({ id: role.roleId, defaultViews: role.defaultViews })),
      views: definition.views.map(view => ({ id: view.id, entity: view.entity, renderer: renderer(view) })), capabilities,
      workflows: definition.workflows.map(workflow => ({ id: workflow.id, label: workflow.label, description: workflow.description,
        trigger: workflow.trigger, capabilityRef: workflow.capabilityRef ?? null, executableBindingRef: workflow.executableBindingRef ?? null,
        policy: workflow.governancePolicy, activationPermitted: false })),
      agents: { declaredDomainPolicyIds: declaredAgents, exactRuntimeIds: declaredAgents.filter(agent => runtimeAgentIds.has(agent)),
        mappingStatus: 'unresolved_between_declarative_and_runtime_registries' }, issues,
    }
  })
  const projectionKeys = sorted(Object.keys(registry))
  return {
    schemaVersion: 1, purpose: 'review_only_crosswalk', repository: 'SpineInnovTech/spineworkspace-live-1', activationPermitted: false, liveReadiness: 'not_evaluated',
    boundaries: ['No runtime taxonomy or activation changes', 'No alias normalization or guessed semantic mappings',
      'Hosts, repository labels and capability names confer no authority', 'No generated spreadsheet schema or public MCP contract changes'],
    counts: { packages: packages.length, domainApps: apps.length, domainOwnedPackages: apps.flatMap(app => app.domainPackages).length,
      sharedPackages: m.apps.SHARED_FRAMEWORK_DOMAIN_PACKAGES.length, roleDomainViews: Object.keys(m.roles.domainViews).length,
      platformRoles: Object.keys(m.roles.roleDomains).length, schemaDomainKeys: m.ontology.DOMAIN_KEY_LIST.length,
      projectionKeys: projectionKeys.length, enumeratedProjectionObjects: enumeration.length, legacyWorkbenchIds: legacyIds.length,
      spreadsheetWorkbenchIds: generatedIds.length, runtimeAgents: runtimeAgents.length, publicMcpTools: m.agents.publicToolNames.length },
    owners, sourceEvidence: evidencePaths(), existingPartitionChecks: 'packages/workbench-config/src/domain-apps.test.ts',
    domainApps: apps.map(app => ({ id: app.id, ...m.identities.DOMAIN_IDENTITIES[app.id], ontologyKey: app.ontologyDomain,
      packages: app.domainPackages, projectionKeys: app.projections, entries: app.entries, primaryEntry: app.primaryEntry, delivery: app.delivery, activationPermitted: false })),
    sharedFramework: { packages: m.apps.SHARED_FRAMEWORK_DOMAIN_PACKAGES, projectionKeys: m.apps.SHARED_FRAMEWORK_PROJECTIONS },
    projections: { enumeratedObjectIds: enumeration, keysExcludedFromEnumeration: projectionKeys.filter(key => !enumeration.includes(key)),
      semantics: 'getAllProjectionIds retains its existing object subset; registry and alias keys are a separate inventory',
      registrations: projectionKeys.map(key => ({ key, objectId: registry[key].id, isEnumeratedKey: enumeration.includes(key),
        sharesObjectWithKeys: projectionKeys.filter(other => other !== key && registry[other] === registry[key]) })) },
    solutionEntries: m.entries.CANONICAL_SOLUTION_ENTRIES.map(entry => ({ publicSolutionSlug: entry.publicSolutionSlug,
      approvedHostnameAliases: entry.approvedHostnameAliases, internalBusinessDomain: entry.internalBusinessDomain,
      operationalProjection: entry.operationalProjection, rendererNamespace: entry.rendererNamespace, defaultView: entry.defaultView, activationPermitted: false })),
    legacyWorkbenchIds: legacyIds, spreadsheetWorkbenchIds: generatedIds, workbookDomainProjectionMap: m.workbook.WORKBOOK_DOMAIN_PROJECTIONS,
    roleDomains: m.roles.roleDomains,
    consolidatedRoleRenderer: { source: 'apps/platform/src/workbench/WorkbenchApp.tsx', dataSource: 'apps/platform/src/workbench/data.ts', status: 'existing_fixture_renderer_not_package_renderer_proof' },
    runtimeAgents: runtimeAgents.map(agent => ({ id: agent.id, family: agent.family, operations: agent.operations, canonicalDomainId: null, domainMapping: 'not_declared_in_runtime_registry' })),
    packages,
    unresolvedDecisions: ['People onboarding targets requisition creation and weakens approval_required to allowed; keep inactive pending owner decision',
      'Support sla-escalation also weakens approval_required to allowed; keep inactive pending owner decision',
      'cs and account-success retain separate role views/packages while sharing one projection object',
      'Projection enumeration exclusions need owner-ratified semantics; preserve existing callers',
      'People, Legal and Platform Administration role exposure remains unresolved/inactive; Administration currently has no registered public entry/projection; owner decision remains required',
      'Provider/executable/agent bindings, renderer exports and legacy/generated identifier semantics require explicit proof'],
  }
}
export const serialize = crosswalk => `${JSON.stringify(crosswalk, null, 2)}\n`
export function summary(crosswalk) {
  const issues = crosswalk.packages.flatMap(item => item.issues.map(finding => ({ package: item.id, ...finding })))
  return { reviewArtifact: artifact, counts: crosswalk.counts, activation: 'blocked', approvalWeakening: issues.filter(finding => finding.code === 'approval_weakening'),
    issueCounts: Object.fromEntries(sorted(new Set(issues.map(finding => finding.code))).map(code => [code, issues.filter(finding => finding.code === code).length])) }
}
async function main() {
  const args = process.argv.slice(2)
  if (args.some(arg => !['--write-review', '--check', '--require-activation-ready'].includes(arg))) throw new Error('unsupported_review_option')
  const crosswalk = buildCrosswalk(await loadCanonicalInputs()), rendered = serialize(crosswalk)
  if (args.includes('--write-review')) writeFileSync(join(root, artifact), rendered)
  if (args.includes('--check') && readFileSync(join(root, artifact), 'utf8') !== rendered) throw new Error('domain_crosswalk_review_drift')
  console.log(JSON.stringify(summary(crosswalk), null, 2))
  // Passing review checks cannot grant activation, even if source defects vanish.
  if (args.includes('--require-activation-ready')) process.exitCode = 2
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error.message); process.exitCode = 1 })
