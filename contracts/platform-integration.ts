export type IntegrationState = 'implemented' | 'preview_only' | 'declared' | 'not_observed' | 'blocked'

export type IntegrationArea = {
  id: string
  label: string
  plane: 'experience' | 'integration' | 'data' | 'intelligence' | 'governance' | 'commercial' | 'delivery'
  state: IntegrationState
  evidence: string
  dependencies: string[]
}

export type IntegrationGate = {
  id: string
  label: string
  state: 'configuration_required' | 'not_observed' | 'blocked' | 'verified'
  evidence: string
}

export const platformIntegration = {
  version: 'spine-platform-integration.v1',
  architecture: {
    platform: 'Adaptive Spine',
    product: 'Adaptive Workbench',
    cognitiveLayer: 'Cognitive Shell',
    loop: 'Continuous Loop',
    memory: 'Digital Memory = Truth + Context + Session Knowledge Bases',
    boundaries: [
      'No cross-workspace memory',
      'AI output never enters canonical truth directly',
      'Private and shared memory remain separate unless deliberately shared',
      'No consequential action without explicit human approval',
    ],
  },
  areas: [
    { id: 'experience.marketing', label: 'Marketing site', plane: 'experience', state: 'implemented', evidence: 'build_verified', dependencies: ['contracts.platform', 'commercial.messaging'] },
    { id: 'experience.platform', label: 'Platform Console', plane: 'experience', state: 'implemented', evidence: 'build_verified', dependencies: ['integration.mcp', 'data.memory', 'governance.execution'] },
    { id: 'experience.workbench', label: 'Human Workbench', plane: 'experience', state: 'implemented', evidence: 'build_verified', dependencies: ['data.memory', 'agents.twin'] },
    { id: 'integration.bindings', label: 'Connector lifecycle and marketplace', plane: 'integration', state: 'preview_only', evidence: 'compiled_discovery', dependencies: ['one-auth', 'provider-readback'] },
    { id: 'integration.mapping', label: 'Category-driven Mapping Studio', plane: 'integration', state: 'implemented', evidence: 'build_verified', dependencies: ['data.fabric', 'agents.mcp'] },
    { id: 'integration.discovery', label: 'Connector object discovery', plane: 'integration', state: 'implemented', evidence: 'build_verified', dependencies: ['integration.bindings', 'data.fabric'] },
    { id: 'data.fabric', label: 'Persistent multimodal Fabric', plane: 'data', state: 'declared', evidence: 'configuration_not_observed', dependencies: ['persistent-store', 'object-readback'] },
    { id: 'data.memory', label: 'Living organization memory', plane: 'data', state: 'preview_only', evidence: 'preview_fixtures', dependencies: ['one-auth', 'persistent-store'] },
    { id: 'agents.twin', label: 'Twin and governed agents', plane: 'intelligence', state: 'preview_only', evidence: 'simulated_agent_runs', dependencies: ['governance.execution', 'agents.mcp'] },
    { id: 'agents.mcp', label: 'Authenticated 29-tool MCP runtime', plane: 'intelligence', state: 'implemented', evidence: 'independent_sdk_parity', dependencies: ['one-auth'] },
    { id: 'governance.execution', label: 'Governed execution and independent readback', plane: 'governance', state: 'preview_only', evidence: 'preview_receipts', dependencies: ['one-auth', 'provider-readback'] },
    { id: 'commercial.billing', label: 'Provider-neutral billing and payment gateway', plane: 'commercial', state: 'preview_only', evidence: 'sandbox_verified_no_live_collection', dependencies: ['one-auth', 'provider-readback'] },
    { id: 'commercial.services', label: 'Integration and KPI enablement services', plane: 'commercial', state: 'implemented', evidence: 'build_verified', dependencies: ['integration.bindings', 'integration.mapping'] },
    { id: 'delivery.google-cloud', label: 'Google Cloud foundation', plane: 'delivery', state: 'declared', evidence: 'source_validated_no_apply', dependencies: ['bitbucket-oidc', 'persistent-store'] },
    { id: 'delivery.buildx', label: 'Buildx Cloud and Bitbucket Pipelines', plane: 'delivery', state: 'implemented', evidence: 'pipeline_contract_verified', dependencies: ['bitbucket-oidc'] },
    { id: 'delivery.cursor', label: 'Cursor Cloud Agent environment', plane: 'delivery', state: 'implemented', evidence: 'environment_contract_verified', dependencies: ['delivery.buildx'] },
    { id: 'delivery.kimi-code', label: 'Kimi Code remote environment', plane: 'delivery', state: 'implemented', evidence: 'environment_contract_verified', dependencies: ['delivery.cursor'] },
    { id: 'delivery.kimi-build', label: 'Kimi Build preview', plane: 'delivery', state: 'implemented', evidence: 'preview_saved:3aea104ce821', dependencies: ['delivery.kimi-code'] },
    { id: 'delivery.replit', label: 'Live Replit synchronization', plane: 'delivery', state: 'blocked', evidence: 'integration_disconnected', dependencies: ['replit-auth'] },
    { id: 'publication.github', label: 'Complete GitHub publication', plane: 'delivery', state: 'blocked', evidence: 'contents_write_unauthorized', dependencies: ['github-auth'] },
    { id: 'publication.production', label: 'Production activation', plane: 'delivery', state: 'not_observed', evidence: 'not_observed', dependencies: ['one-auth', 'persistent-store', 'provider-readback'] },
    { id: 'commercial.payments-live', label: 'Live payment collection and reconciliation', plane: 'commercial', state: 'not_observed', evidence: 'not_observed', dependencies: ['provider-readback', 'publication.production'] },
  ] satisfies IntegrationArea[],
  gates: [
    { id: 'one-auth', label: 'One Auth verified principals', state: 'configuration_required', evidence: 'JWKS, issuer, and audience required' },
    { id: 'persistent-store', label: 'Durable SQL and object-store readback', state: 'configuration_required', evidence: 'Not observed' },
    { id: 'provider-readback', label: 'Independent provider readback', state: 'not_observed', evidence: 'Not observed' },
    { id: 'live-kpi', label: 'Live KPI calculation from authorized records', state: 'not_observed', evidence: 'Not observed' },
    { id: 'github-auth', label: 'Complete source publication', state: 'blocked', evidence: 'Contents write unauthorized' },
    { id: 'replit-auth', label: 'Live Replit synchronization', state: 'blocked', evidence: 'Integration disconnected' },
    { id: 'production', label: 'Production activation and reconciliation', state: 'not_observed', evidence: 'Not observed' },
  ] satisfies IntegrationGate[],
}

export function getPlatformIntegrationManifest() {
  return structuredClone(platformIntegration)
}
