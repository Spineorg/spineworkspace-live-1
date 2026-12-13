export type ServiceKind = 'microservice' | 'application' | 'infrastructure'
export type ServiceLayer = 'Experience' | 'Edge' | 'Identity' | 'Capability' | 'Context' | 'Execution' | 'Commercial' | 'Infrastructure'
export type ServiceRelationship = 'runtime' | 'identity' | 'context' | 'persistence'

export type ServiceDependency = {
  serviceId: string
  relationship: ServiceRelationship
  detail: string
}

export type ServiceBlueprint = {
  kind: ServiceKind
  layer: ServiceLayer
  description: string
  packageName: string
  port: number | null
  contract: string
  version: string
  health: string | null
  readiness: string | null
  source: 'service_manifest' | 'application_manifest' | 'deployment_manifest' | 'wrangler_manifest'
  dependencies: ServiceDependency[]
}

export const serviceBlueprints: Record<string, ServiceBlueprint> = {
  platform: {
    kind: 'application', layer: 'Experience', description: 'Platform Hono API, tRPC contracts, and administrative console.', packageName: '@spineworkspace/platform', port: 3000,
    contract: 'platform-api.v1', version: 'workspace', health: '/health', readiness: '/health/ready', source: 'application_manifest',
    dependencies: [
      { serviceId: 'gateway', relationship: 'runtime', detail: 'SPINE_GATEWAY_URL and marketplace observations' },
      { serviceId: 'one-auth', relationship: 'identity', detail: 'One Auth principal and tenant resolution' },
    ],
  },
  marketing: {
    kind: 'application', layer: 'Experience', description: 'Public marketing frontend served as a static application.', packageName: '@spineworkspace/marketing', port: 8080,
    contract: 'static-web.v1', version: 'workspace', health: '/', readiness: '/', source: 'application_manifest', dependencies: [],
  },
  workbench: {
    kind: 'application', layer: 'Experience', description: 'Human Workbench PWA consuming authorized platform projections.', packageName: '@spineworkspace/workbench-ui', port: 8081,
    contract: 'workbench-projection.v1', version: 'workspace', health: '/', readiness: '/', source: 'application_manifest',
    dependencies: [{ serviceId: 'platform', relationship: 'context', detail: 'Organization memory and Customer Zero projections' }],
  },
  gateway: {
    kind: 'microservice', layer: 'Edge', description: 'Gateway proxy and public catalog observation boundary.', packageName: '@spineworkspace/gateway', port: null,
    contract: 'spine-gateway.v1', version: 'manifest', health: '/health', readiness: '/health/ready', source: 'service_manifest', dependencies: [],
  },
  'one-auth': {
    kind: 'microservice', layer: 'Identity', description: 'OAuth discovery, One Auth session boundary, and identity metadata.', packageName: '@spineworkspace/one-auth-service', port: 4102,
    contract: 'one-auth-oauth.v1', version: 'manifest', health: '/health', readiness: '/health/ready', source: 'service_manifest', dependencies: [],
  },
  marketplace: {
    kind: 'microservice', layer: 'Edge', description: 'Marketplace registry, listing, installation, and onboarding contracts.', packageName: '@spineworkspace/marketplace-service', port: 4103,
    contract: 'spine-profile-bindings.v1', version: 'manifest', health: '/health', readiness: '/health/ready', source: 'service_manifest', dependencies: [],
  },
  'mcp-pool': {
    kind: 'microservice', layer: 'Capability', description: 'Tenant MCP pool declarations and host capability availability surface.', packageName: '@spineworkspace/mcp-pool-service', port: 4104,
    contract: 'tenant-mcp-pool.v1', version: 'manifest', health: '/health', readiness: '/health/ready', source: 'service_manifest', dependencies: [],
  },
  'spine-fabric': {
    kind: 'microservice', layer: 'Context', description: 'Multimodal Fabric records, artifacts, provenance, and object readback.', packageName: '@spineworkspace/spine-fabric-service', port: 4105,
    contract: 'spine-fabric-multimodal-context.v1', version: 'manifest', health: '/health', readiness: '/health/ready', source: 'service_manifest',
    dependencies: [
      { serviceId: 'one-auth', relationship: 'identity', detail: 'JWKS, tenant/workspace membership, and fabric.read' },
      { serviceId: 'database', relationship: 'persistence', detail: 'Fabric metadata and persistent read models' },
    ],
  },
  execution: {
    kind: 'microservice', layer: 'Execution', description: 'Governed execution proxy for plans, approvals, receipts, and readback.', packageName: '@spineworkspace/execution-service', port: 4106,
    contract: 'governed-execution.v1', version: 'manifest', health: '/health', readiness: '/health/ready', source: 'service_manifest',
    dependencies: [{ serviceId: 'platform', relationship: 'runtime', detail: 'PLATFORM_EXECUTION_URL governed application lifecycle' }],
  },
  'mcp-connector': {
    kind: 'microservice', layer: 'Capability', description: 'Spine Network MCP JSON-RPC boundary with the ratified public tool contract.', packageName: '@spineworkspace/mcp-connector-service', port: 4107,
    contract: 'spine-network-mcp.v1', version: 'manifest', health: '/health', readiness: '/health/ready', source: 'service_manifest',
    dependencies: [
      { serviceId: 'gateway', relationship: 'runtime', detail: 'SPINE_GATEWAY_URL capability transport' },
      { serviceId: 'one-auth', relationship: 'identity', detail: 'OAuth/JWKS scopes and principal isolation' },
    ],
  },
  'payment-gateway': {
    kind: 'microservice', layer: 'Commercial', description: 'Provider-neutral billing and entitlement proxy boundary.', packageName: '@spineworkspace/payment-gateway', port: 4108,
    contract: 'provider-neutral-billing.v1', version: 'manifest', health: '/health', readiness: '/health/ready', source: 'service_manifest',
    dependencies: [{ serviceId: 'platform', relationship: 'runtime', detail: 'PLATFORM_BILLING_URL billing application lifecycle' }],
  },
  'spine-guide': {
    kind: 'microservice', layer: 'Capability', description: 'Engineering Delivery Copilot with deterministic metadata tools.', packageName: 'spine-guide', port: 8080,
    contract: 'spine-guide.v1', version: '0.1.0', health: null, readiness: null, source: 'service_manifest',
    dependencies: [],
  },
  database: {
    kind: 'infrastructure', layer: 'Infrastructure', description: 'MySQL 8.4 persistence resource used by deployment manifests.', packageName: 'mysql:8.4', port: 3306,
    contract: 'mysql.v8.4', version: '8.4', health: null, readiness: null, source: 'deployment_manifest', dependencies: [],
  },
  'service-management': {
    kind: 'application', layer: 'Experience', description: 'Portable Service Management surface built from the Platform implementation; an independent preview with its own Pages target, not a fourth application.', packageName: '@spineworkspace/service-management-ui', port: 3010,
    contract: 'static-web.v1', version: 'workspace', health: '/', readiness: '/', source: 'application_manifest',
    dependencies: [{ serviceId: 'service-management-api', relationship: 'runtime', detail: 'VITE_SERVICE_MANAGEMENT_API_URL control-plane API' }],
  },
  'service-management-api': {
    kind: 'microservice', layer: 'Edge', description: 'Service Management control-plane API Worker: services, runners, topology, Cloudflare and models.dev.', packageName: '@spineworkspace/service-management-api', port: 8787,
    contract: 'service-management-api.v1', version: 'workspace', health: '/health', readiness: '/health/ready', source: 'wrangler_manifest', dependencies: [],
  },
}

export type DeploymentRunner = {
  id: string
  label: string
  kind: 'local_process' | 'container' | 'cloud_runtime' | 'build_job'
  environment: string
  serviceIds: string[]
  coverage: 'full' | 'partial'
  evidence: 'declared'
  command?: string
  note: string
}

const deployableServiceIds = ['platform', 'marketing', 'workbench', 'gateway', 'one-auth', 'marketplace', 'mcp-pool', 'spine-fabric', 'execution', 'mcp-connector', 'payment-gateway']
const microserviceIds = ['gateway', 'one-auth', 'marketplace', 'mcp-pool', 'spine-fabric', 'execution', 'mcp-connector', 'payment-gateway']
// The gateway is a Cloudflare Worker (services/gateway/wrangler.toml): no container or App Platform manifest runs it.
const containerServiceIds = deployableServiceIds.filter((id) => id !== 'gateway')
const containerMicroserviceIds = microserviceIds.filter((id) => id !== 'gateway')
const containerBuildableIds = ['spine-guide']

export const deploymentRunners: DeploymentRunner[] = [
  {
    id: 'node-development', label: 'Node development processes', kind: 'local_process', environment: 'Development', serviceIds: deployableServiceIds,
    coverage: 'full', evidence: 'declared', command: 'npx --yes pnpm@9.15.9 -r --parallel dev',
    note: 'Package development commands and default ports are declared. Running processes are not inferred. Python services are not started by pnpm.',
  },
  {
    id: 'docker-compose-prod', label: 'Docker Compose production profile', kind: 'container', environment: 'Production / self-hosted', serviceIds: [...containerServiceIds, 'database'],
    coverage: 'partial', evidence: 'declared', command: 'docker compose -f infra/docker/docker-compose.prod.yml up --build',
    note: 'Includes all Node applications, seven microservices, and MySQL. spine-guide is not wired in docker-compose.prod.yml yet. Container health must be observed independently.',
  },
  {
    id: 'replit-autoscale', label: 'Replit autoscale runner', kind: 'cloud_runtime', environment: 'Replit', serviceIds: ['platform'],
    coverage: 'partial', evidence: 'declared', command: 'pnpm --filter @spineworkspace/platform start',
    note: 'The current Replit deployment runs the Platform application only. Live synchronization is not observed here.',
  },
  {
    id: 'aws-ecs-fargate', label: 'AWS ECS Fargate', kind: 'cloud_runtime', environment: 'AWS', serviceIds: containerMicroserviceIds,
    coverage: 'partial', evidence: 'declared',
    note: 'Current Terraform declares seven microservice task definitions. The Platform application task is not included.',
  },
  {
    id: 'digitalocean-app-platform', label: 'DigitalOcean App Platform', kind: 'cloud_runtime', environment: 'DigitalOcean', serviceIds: containerServiceIds,
    coverage: 'full', evidence: 'declared',
    note: 'Application services and workers are declared; the external database is configured separately. No live runtime state is inferred.',
  },
  {
    id: 'kimi-build-preview', label: 'Kimi Build preview runner', kind: 'cloud_runtime', environment: 'Kimi Build', serviceIds: ['platform'],
    coverage: 'partial', evidence: 'declared', command: 'node dist/boot.js',
    note: 'The root preview package starts the Platform application. This is a preview runner, not production activation.',
  },
  {
    id: 'buildx-cloud', label: 'Docker Buildx Cloud', kind: 'build_job', environment: 'Cloud build', serviceIds: [...deployableServiceIds, ...containerBuildableIds],
    coverage: 'full', evidence: 'declared',
    note: 'Build-only runner for declared image builds. spine-guide has a Dockerfile but is not verified in docker-compose.prod.yml. A completed image build does not prove an active service runner.',
  },
  {
    id: 'cloudflare-workers', label: 'Cloudflare Workers', kind: 'cloud_runtime', environment: 'Cloudflare', serviceIds: [],
    coverage: 'partial', evidence: 'declared', command: 'npx wrangler deploy',
    note: 'Services with a wrangler.toml or wrangler.jsonc. Service Management fills this list from those files; a deployment is observed only through the Cloudflare inventory.',
  },
  {
    id: 'cloudflare-pages', label: 'Cloudflare Pages', kind: 'cloud_runtime', environment: 'Cloudflare', serviceIds: ['service-management'],
    coverage: 'partial', evidence: 'declared', command: 'npx wrangler pages deploy packages/service-management-ui/dist --project-name spine-service-management',
    note: 'Static control-plane screens. A published deployment is observed only through the Cloudflare inventory.',
  },
]

export type WorkloadRunner = {
  id: string
  label: string
  owner: string
  entry: string
  state: 'simulated' | 'declared'
  evidence: 'simulated' | 'declaration_only'
  note: string
}

export const workloadRunners: WorkloadRunner[] = [
  {
    id: 'agent-runner', label: 'Agent runner', owner: 'Agent Platform', entry: 'packages/agents/src/runner.ts', state: 'simulated', evidence: 'simulated',
    note: 'Validates scope and produces deterministic traces/proposals. It does not dispatch a live model or external execution.',
  },
  {
    id: 'model-gateway', label: 'Model gateway', owner: 'Intelligence Runtime', entry: 'packages/models.dev/src/gateway.ts', state: 'declared', evidence: 'declaration_only',
    note: 'OpenAI-compatible provider client exists. Availability depends on configured model endpoints and credentials.',
  },
  {
    id: 'migration-runner', label: 'Database migration runner', owner: 'Data Platform', entry: 'packages/database/src/migrate.ts', state: 'declared', evidence: 'declaration_only',
    note: 'Migration execution is an explicit job, not a long-running service. Applied state requires a migration ledger readback.',
  },
  {
    id: 'deployment-runner', label: 'Deployment orchestrator', owner: 'Release Engineering', entry: 'tools/deploy.mjs', state: 'declared', evidence: 'declaration_only',
    note: 'Scoped deployment workflow with dry-run and explicit execution modes. Deployment and reconciliation remain separate evidence states.',
  },
  {
    id: 'release-runner', label: 'Release evidence builder', owner: 'Release Engineering', entry: 'tools/release.mjs + tools/build-root.mjs', state: 'declared', evidence: 'declaration_only',
    note: 'Build-time release and preview packaging jobs. These do not represent long-running application services.',
  },
]

export type ProbeState = 'healthy' | 'reachable' | 'degraded' | 'unavailable' | 'mismatch' | 'not_configured' | 'configuration_invalid' | 'unsupported'
export type EndpointProbe = {
  endpoint: 'health' | 'readiness'
  path: string
  ok: boolean
  httpStatus: number | null
  latencyMs: number | null
  reportedService: string | null
  reportedStatus: string | null
  evidence: 'http_observed' | 'not_observed' | 'unsupported'
  reason?: string
}

export type ServiceObservation = {
  serviceId: string
  state: ProbeState
  configured: boolean
  observedAt: string | null
  health: EndpointProbe | null
  readiness: EndpointProbe | null
}

export type ServiceDescriptor = ServiceBlueprint & {
  id: string
  owner: string
  entry: string
  runnerIds: string[]
  observation: ServiceObservation
}

export type ServiceManagementInventory = {
  schemaVersion: 'service-management.v1'
  services: ServiceDescriptor[]
  runners: DeploymentRunner[]
  workloads: WorkloadRunner[]
  observationPolicy: {
    mode: 'on_demand'
    history: 'not_persisted'
    control: 'read_only'
    note: string
  }
}

export type ServiceProbeResult = {
  observations: ServiceObservation[]
  configuredCount: number
  probedAt: string
}
