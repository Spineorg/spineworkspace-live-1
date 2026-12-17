import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const MCP_SERVER_SCHEMA = 'https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json'
const CLAUDE_MARKETPLACE_SCHEMA = 'https://json.schemastore.org/claude-code-marketplace.json'
const CANONICAL_REPO_URL = 'https://github.com/Spineorg/spineworkspace-live-1'
const CANONICAL_MCP_BASE_URL = 'https://mcp.spineworkspace.com'
const CANONICAL_MCP_ENDPOINT = 'https://mcp.spineworkspace.com/mcp'
const CANONICAL_AUTH_ISSUER = 'https://auth.spineworkspace.com'
const CANONICAL_AUTH_AUDIENCE = 'spine-runtime'
const DISALLOWED_BARE_GATEWAY = 'https://mcp-gateway.spineworkspace.com/mcp'

const sha256 = value => `sha256:${createHash('sha256').update(value).digest('hex')}`

export const FIRST_PARTY_MCP_SERVERS = [
  {
    id: 'spinenetworkMCP',
    name: 'com.spineworkspace/spine-network-edge',
    title: 'Spine Network MCP (Public Edge)',
    description:
      'Authenticated public Spine Network MCP edge exposing the ratified 29 semantic tools for continuity, business context, permitted memory, and governed action proposals.',
    version: '1.1.0',
    servicePath: 'services/mcp-connector',
    manifestPath: 'services/mcp-connector/server.json',
    exposure: 'public_edge',
    profile: 'runtime',
    publiclyExposed: true,
    runtime: 'node-http-service',
    portability: 'adapter_required',
    transport: 'streamable-http',
    endpoint: CANONICAL_MCP_ENDPOINT,
    authScheme: 'one-auth-oauth2',
    allowedTenants: [],
    publicToolsContract: 'services/mcp-connector/contracts/public-tools.json',
    envVars: [
      { name: 'SPINEWORKSPACE_MCP_URL', description: 'Canonical Spine Network MCP base URL', isRequired: true, isSecret: false, default: CANONICAL_MCP_BASE_URL },
      { name: 'SPINEWORKSPACE_TENANT_ID', description: 'Authorized tenant identifier', isRequired: true, isSecret: false },
      { name: 'SPINEWORKSPACE_ORGANIZATION_ID', description: 'Authorized organization identifier', isRequired: true, isSecret: false },
      { name: 'SPINEWORKSPACE_CLIENT_ID', description: 'OAuth / host client identifier', isRequired: true, isSecret: false },
      { name: 'SPINEWORKSPACE_ACCOUNT_ID', description: 'Optional account scope identifier', isRequired: false, isSecret: false },
    ],
  },
  {
    id: 'mcp-gateway',
    name: 'com.spineworkspace/mcp-gateway',
    title: 'Spine MCP Gateway (Internal)',
    description:
      'Internal Cloudflare Worker gateway mediating authenticated tenant context, vault references, and federated upstream MCP routing behind the public edge.',
    version: '1.0.0',
    servicePath: 'services/mcp-gateway',
    manifestPath: 'services/mcp-gateway/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    runtime: 'cloudflare-worker',
    portability: 'worker_configured',
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    publicToolsContract: null,
    envVars: [],
  },
  {
    id: 'mcp-pool',
    name: 'com.spineworkspace/mcp-pool',
    title: 'Tenant MCP Pool & Registry (Internal)',
    description:
      'Internal tenant MCP Pool lifecycle, dynamic tenant registration projection, host environment inventory (Discovery != Eligibility), and host-first capability resolution.',
    version: '1.0.0',
    servicePath: 'services/mcp-pool',
    manifestPath: 'services/mcp-pool/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    runtime: 'node-service-with-worker-entry',
    portability: 'adapter_required',
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    publicToolsContract: null,
    envVars: [],
  },
  {
    id: 'ai-provider-mcp',
    name: 'com.spineworkspace/ai-provider-mcp',
    title: 'AI Provider MCP (Internal)',
    description:
      'Internal Cloudflare Worker MCP server exposing admitted model-provider catalog discovery and routing inspection backed by @spineworkspace/models.dev.',
    version: '1.0.0',
    servicePath: 'services/ai-provider-mcp',
    manifestPath: 'services/ai-provider-mcp/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    runtime: 'cloudflare-worker',
    portability: 'worker_configured',
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    publicToolsContract: null,
    envVars: [],
  },
  {
    id: 'deployment-mcp',
    name: 'com.spineworkspace/deployment-mcp',
    title: 'Deployment MCP (Internal Engineering)',
    description:
      'Internal governed deployment planning, preflight validation, and readback verification MCP server for Cloudflare and multi-target release workflows.',
    version: '1.0.0',
    servicePath: 'services/deployment-mcp',
    manifestPath: 'services/deployment-mcp/server.json',
    exposure: 'engineering_dev',
    profile: 'dev',
    publiclyExposed: false,
    runtime: 'cloudflare-worker',
    portability: 'worker_configured',
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    publicToolsContract: null,
    envVars: [],
  },
  {
    id: 'dev-mcp',
    name: 'com.spineworkspace/dev-mcp',
    title: 'Engineering Dev MCP (Internal Engineering)',
    description:
      'Internal Profile 1 engineering MCP server providing repository route diagnostics, bounded delegation, and contract evidence tooling.',
    version: '1.0.0',
    servicePath: 'services/dev-mcp',
    manifestPath: 'services/dev-mcp/server.json',
    exposure: 'engineering_dev',
    profile: 'dev',
    publiclyExposed: false,
    runtime: 'cloudflare-worker',
    portability: 'worker_configured',
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    publicToolsContract: null,
    envVars: [],
  },
  {
    id: 'integration-management-mcp',
    name: 'com.spineworkspace/integration-management-mcp',
    title: 'Integration Management MCP (Internal)',
    description:
      'Internal canonical capability registry authority managing connector lifecycles, schema versions, sync jobs, and webhooks.',
    version: '1.0.0',
    servicePath: 'services/integration-management-mcp',
    manifestPath: 'services/integration-management-mcp/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    runtime: 'cloudflare-worker',
    portability: 'worker_configured',
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    publicToolsContract: null,
    envVars: [],
  },
  {
    id: 'provider-management-mcp',
    name: 'com.spineworkspace/provider-management-mcp',
    title: 'Provider Management MCP (Internal)',
    description:
      'Internal MCP server for managing provider applications, OAuth connection lifecycles, and connection health behind Hermes governance.',
    version: '1.0.0',
    servicePath: 'services/provider-management-mcp',
    manifestPath: 'services/provider-management-mcp/server.json',
    exposure: 'internal_control_plane',
    profile: 'runtime',
    publiclyExposed: false,
    runtime: 'cloudflare-worker',
    portability: 'worker_configured',
    transport: 'streamable-http',
    endpoint: null,
    authScheme: 'internal-service-binding',
    allowedTenants: [],
    publicToolsContract: null,
    envVars: [],
  },
]

const SPINE_NETWORK_ENV_TEMPLATE = {
  SPINEWORKSPACE_MCP_URL: CANONICAL_MCP_BASE_URL,
  SPINEWORKSPACE_TENANT_ID: '${SPINEWORKSPACE_TENANT_ID}',
  SPINEWORKSPACE_ORGANIZATION_ID: '${SPINEWORKSPACE_ORGANIZATION_ID}',
  SPINEWORKSPACE_CLIENT_ID: '${SPINEWORKSPACE_CLIENT_ID}',
  SPINEWORKSPACE_ACCOUNT_ID: '${SPINEWORKSPACE_ACCOUNT_ID}',
}

function buildRemoteServerEntry() {
  return {
    type: 'http',
    url: CANONICAL_MCP_ENDPOINT,
    headers: {
      'X-Spine-Tenant-Id': '${SPINEWORKSPACE_TENANT_ID}',
      'X-Spine-Organization-Id': '${SPINEWORKSPACE_ORGANIZATION_ID}',
      'X-Spine-Client-Id': '${SPINEWORKSPACE_CLIENT_ID}',
      'X-Spine-Account-Id': '${SPINEWORKSPACE_ACCOUNT_ID}',
    },
    env: SPINE_NETWORK_ENV_TEMPLATE,
  }
}

function buildStdioBridgeEntry() {
  return {
    command: 'npx',
    args: ['-y', 'iw-spine-network@1.1.0'],
    env: {
      ...SPINE_NETWORK_ENV_TEMPLATE,
    },
  }
}

function renderTomlPlugin(hostTitle) {
  return [
    `# Spine Network MCP configuration for ${hostTitle}`,
    '# Rule R27: Parameterized spinenetworkMCP binding (One Auth OAuth2; no embedded secrets).',
    '',
    '[mcp_servers.spinenetworkMCP]',
    `url = "${CANONICAL_MCP_ENDPOINT}"`,
    'transport = "streamable-http"',
    'auth = "oauth2"',
    '',
    '[mcp_servers.spinenetworkMCP.env]',
    `SPINEWORKSPACE_MCP_URL = "${CANONICAL_MCP_BASE_URL}"`,
    'SPINEWORKSPACE_TENANT_ID = "${SPINEWORKSPACE_TENANT_ID}"',
    'SPINEWORKSPACE_ORGANIZATION_ID = "${SPINEWORKSPACE_ORGANIZATION_ID}"',
    'SPINEWORKSPACE_CLIENT_ID = "${SPINEWORKSPACE_CLIENT_ID}"',
    'SPINEWORKSPACE_ACCOUNT_ID = "${SPINEWORKSPACE_ACCOUNT_ID}"',
    '',
  ].join('\n')
}

export const HOST_PLUGINS = [
  {
    id: 'claude-code',
    name: 'spine-network-claude-code',
    displayName: 'Spine Network for Claude Code & Cowork',
    hostFamily: 'claude',
    transport: 'streamable-http',
    installFormat: 'claude-plugin',
    configFiles: ['.claude-plugin/plugin.json', '.claude-plugin/marketplace.json', '.mcp.json'],
    renderFiles: meta => ({
      '.claude-plugin/plugin.json': JSON.stringify({
        name: 'spine-network',
        version: meta.version,
        description: 'Governed Spine Network MCP plugin exposing the ratified 29 semantic tools via One Auth OAuth2.',
        author: { name: 'Spine Workspace', url: 'https://spineworkspace.com' },
        homepage: 'https://spineworkspace.com',
        repository: CANONICAL_REPO_URL,
        mcpServers: './.mcp.json',
        metadata: meta.metadata,
      }, null, 2) + '\n',
      '.claude-plugin/marketplace.json': JSON.stringify({
        $schema: CLAUDE_MARKETPLACE_SCHEMA,
        name: 'spineworkspace',
        description: 'Canonical Spine Workspace host plugin marketplace manifest.',
        owner: { name: 'Spine Workspace', url: 'https://spineworkspace.com' },
        plugins: [
          {
            name: 'spine-network',
            source: './',
            displayName: 'Spine Network',
            description: 'Spine Network MCP: governed business context, Work, memory, and approved actions.',
            category: 'Spine Workspace',
            tags: ['spine', 'mcp', 'continuity', 'governance'],
          },
        ],
      }, null, 2) + '\n',
      '.mcp.json': JSON.stringify({
        mcpServers: {
          spinenetworkMCP: buildRemoteServerEntry(),
        },
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'claude-desktop',
    name: 'spine-network-claude-desktop',
    displayName: 'Spine Network for Claude Desktop',
    hostFamily: 'claude',
    transport: 'stdio',
    installFormat: 'claude-desktop-config',
    configFiles: ['plugin.json', 'claude_desktop_config.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'claude_desktop_config.json': JSON.stringify({
        mcpServers: {
          spinenetworkMCP: buildStdioBridgeEntry(),
        },
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'cursor',
    name: 'spine-network-cursor',
    displayName: 'Spine Network for Cursor',
    hostFamily: 'cursor',
    transport: 'streamable-http',
    installFormat: 'cursor-mcp',
    configFiles: ['plugin.json', 'mcp.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'mcp.json': JSON.stringify({
        mcpServers: {
          spinenetworkMCP: buildRemoteServerEntry(),
        },
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'antigravity',
    name: 'spine-network-antigravity',
    displayName: 'Spine Network for Antigravity',
    hostFamily: 'gemini',
    transport: 'streamable-http',
    installFormat: 'antigravity-mcp',
    configFiles: ['plugin.json', 'mcp_config.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'mcp_config.json': JSON.stringify({
        mcpServers: {
          spinenetworkMCP: {
            serverUrl: CANONICAL_MCP_ENDPOINT,
            headers: buildRemoteServerEntry().headers,
            env: SPINE_NETWORK_ENV_TEMPLATE,
          },
        },
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'gemini-cli',
    name: 'spine-network-gemini-cli',
    displayName: 'Spine Network for Gemini CLI',
    hostFamily: 'gemini',
    transport: 'streamable-http',
    installFormat: 'gemini-settings',
    configFiles: ['plugin.json', 'settings.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'settings.json': JSON.stringify({
        mcpServers: {
          spinenetworkMCP: {
            httpUrl: CANONICAL_MCP_ENDPOINT,
            headers: buildRemoteServerEntry().headers,
            env: SPINE_NETWORK_ENV_TEMPLATE,
          },
        },
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'chatgpt',
    name: 'spine-network-chatgpt',
    displayName: 'Spine Network for OpenAI ChatGPT',
    hostFamily: 'chatgpt',
    transport: 'streamable-http',
    installFormat: 'openai-mcp-connector',
    configFiles: ['plugin.json', 'connector.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'connector.json': JSON.stringify({
        id: 'spinenetworkMCP',
        name: 'Spine Network',
        transport: 'streamable-http',
        serverUrl: CANONICAL_MCP_ENDPOINT,
        authentication: {
          type: 'oauth2',
          grantType: 'authorization_code_pkce',
          issuer: CANONICAL_AUTH_ISSUER,
          audience: CANONICAL_AUTH_AUDIENCE,
        },
        parameters: SPINE_NETWORK_ENV_TEMPLATE,
        ratifiedToolCount: 29,
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'codex',
    name: 'spine-network-codex',
    displayName: 'Spine Network for OpenAI Codex',
    hostFamily: 'codex',
    transport: 'streamable-http',
    installFormat: 'codex-toml',
    configFiles: ['plugin.json', 'config.toml'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'config.toml': renderTomlPlugin('OpenAI Codex'),
    }),
  },
  {
    id: 'vscode-copilot',
    name: 'spine-network-vscode-copilot',
    displayName: 'Spine Network for VS Code & GitHub Copilot',
    hostFamily: 'copilot',
    transport: 'streamable-http',
    installFormat: 'vscode-mcp',
    configFiles: ['plugin.json', 'mcp.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'mcp.json': JSON.stringify({
        servers: {
          spinenetworkMCP: buildRemoteServerEntry(),
        },
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'windsurf',
    name: 'spine-network-windsurf',
    displayName: 'Spine Network for Windsurf',
    hostFamily: 'windsurf',
    transport: 'streamable-http',
    installFormat: 'windsurf-mcp',
    configFiles: ['plugin.json', 'mcp_config.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'mcp_config.json': JSON.stringify({
        mcpServers: {
          spinenetworkMCP: {
            serverUrl: CANONICAL_MCP_ENDPOINT,
            headers: buildRemoteServerEntry().headers,
            env: SPINE_NETWORK_ENV_TEMPLATE,
          },
        },
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'opencode',
    name: 'spine-network-opencode',
    displayName: 'Spine Network for OpenCode',
    hostFamily: 'opencode',
    transport: 'streamable-http',
    installFormat: 'opencode-json',
    configFiles: ['plugin.json', 'opencode.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'opencode.json': JSON.stringify({
        mcp: {
          spinenetworkMCP: {
            type: 'remote',
            url: CANONICAL_MCP_ENDPOINT,
            headers: buildRemoteServerEntry().headers,
            environment: SPINE_NETWORK_ENV_TEMPLATE,
            enabled: true,
          },
        },
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'kimi',
    name: 'spine-network-kimi',
    displayName: 'Spine Network for Kimi Code',
    hostFamily: 'kimi',
    transport: 'streamable-http',
    installFormat: 'kimi-mcp',
    configFiles: ['plugin.json', 'mcp.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify({
        ...meta.pluginManifest,
        hostConnectorRef: 'config/hosts/kimi-connector.json',
      }, null, 2) + '\n',
      'mcp.json': JSON.stringify({
        mcpServers: {
          spinenetworkMCP: buildRemoteServerEntry(),
        },
      }, null, 2) + '\n',
    }),
  },
  {
    id: 'grok',
    name: 'spine-network-grok',
    displayName: 'Spine Network for Grok & Grok Build',
    hostFamily: 'grok',
    transport: 'streamable-http',
    installFormat: 'grok-toml',
    configFiles: ['plugin.json', 'config.toml'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'config.toml': renderTomlPlugin('Grok & Grok Build'),
    }),
  },
  {
    id: 'generic-mcp',
    name: 'spine-network-generic-mcp',
    displayName: 'Spine Network for Generic MCP Clients',
    hostFamily: 'generic',
    transport: 'streamable-http',
    installFormat: 'generic-mcp',
    configFiles: ['plugin.json', 'mcp.json', 'stdio-bridge.json'],
    renderFiles: meta => ({
      'plugin.json': JSON.stringify(meta.pluginManifest, null, 2) + '\n',
      'mcp.json': JSON.stringify({
        mcpServers: {
          spinenetworkMCP: buildRemoteServerEntry(),
        },
      }, null, 2) + '\n',
      'stdio-bridge.json': JSON.stringify({
        mcpServers: {
          spinenetworkMCP: buildStdioBridgeEntry(),
        },
      }, null, 2) + '\n',
    }),
  },
]

function buildServerJson(server) {
  const doc = {
    $schema: MCP_SERVER_SCHEMA,
    name: server.name,
    title: server.title,
    description: server.description,
    websiteUrl: 'https://spineworkspace.com',
    repository: {
      url: CANONICAL_REPO_URL,
      source: 'github',
      subfolder: server.servicePath,
    },
    version: server.version,
    _meta: {
      'com.spineworkspace/mcp': {
        serverId: server.id,
        exposure: server.exposure,
        profile: server.profile,
        publiclyExposed: server.publiclyExposed,
        authScheme: server.authScheme,
        runtime: server.runtime,
        portability: server.portability,
        observation: 'declared_only',
        allowedTenants: server.allowedTenants,
        ...(server.publicToolsContract ? { publicToolsContract: server.publicToolsContract, ratifiedToolCount: 29 } : {}),
      },
    },
  }
  if (server.endpoint) {
    doc.remotes = [
      {
        type: 'streamable-http',
        url: server.endpoint,
      },
    ]
  }
  if (server.envVars.length > 0) {
    doc.packages = [
      {
        registryType: 'npm',
        registryBaseUrl: 'https://registry.npmjs.org',
        identifier: 'iw-spine-network',
        version: '1.1.0',
        transport: { type: 'stdio' },
        environmentVariables: server.envVars.map(envVar => ({
          name: envVar.name,
          description: envVar.description,
          isRequired: envVar.isRequired,
          isSecret: envVar.isSecret,
          format: 'string',
          ...(envVar.default ? { default: envVar.default } : {}),
        })),
      },
    ]
  }
  return JSON.stringify(doc, null, 2) + '\n'
}

function buildPluginReadme(plugin) {
  return [
    `# ${plugin.displayName}`,
    '',
    `Canonical Spine Workspace host plugin for **${plugin.displayName}** (\`${plugin.id}\`).`,
    '',
    '## Contract',
    '',
    `- **MCP server key:** \`spinenetworkMCP\``,
    `- **Endpoint:** \`${CANONICAL_MCP_ENDPOINT}\``,
    `- **Transport:** \`${plugin.transport}\``,
    `- **Authentication:** One Auth OAuth2 (\`${CANONICAL_AUTH_ISSUER}\`, audience \`${CANONICAL_AUTH_AUDIENCE}\`)`,
    '- **Public tool surface:** Ratified 29 semantic tools (`services/mcp-connector/contracts/public-tools.json`)',
    '- **Evidence posture:** Declared configuration only (`Discovery != Eligibility`; no credentials stored in plugin files)',
    '',
    '## Required parameters (Rule R27)',
    '',
    '- `SPINEWORKSPACE_MCP_URL` (`https://mcp.spineworkspace.com`)',
    '- `SPINEWORKSPACE_TENANT_ID`',
    '- `SPINEWORKSPACE_ORGANIZATION_ID`',
    '- `SPINEWORKSPACE_CLIENT_ID`',
    '- `SPINEWORKSPACE_ACCOUNT_ID` (optional)',
    '',
    '## Files',
    '',
    ...plugin.configFiles.map(file => `- \`${file}\``),
    '',
  ].join('\n')
}

export function buildMcpEcosystemFiles(rootDir = fileURLToPath(new URL('..', import.meta.url))) {
  const root = resolve(rootDir)
  const publicToolsPath = join(root, 'services/mcp-connector/contracts/public-tools.json')
  const publicToolsRaw = readFileSync(publicToolsPath, 'utf8')
  const publicTools = JSON.parse(publicToolsRaw)
  if (!Array.isArray(publicTools) || publicTools.length !== 29) {
    throw new Error(`Expected 29 ratified public MCP tools, found ${publicTools?.length}`)
  }
  const publicToolsChecksum = sha256(publicToolsRaw)

  const globalMcpPath = join(root, 'config/capabilities/mcp-global.json')
  const globalMcp = JSON.parse(readFileSync(globalMcpPath, 'utf8'))

  const files = new Map()
  const serverEntries = []

  // Include the published stdio CLI package descriptor
  const stdioManifestRel = 'packages/spine-network/server.json'
  const stdioManifestContent = readFileSync(join(root, stdioManifestRel), 'utf8')
  serverEntries.push({
    id: 'iw-spine-network-stdio',
    registryIdentifier: 'com.spineworkspace/spine-network',
    title: 'Spine Network MCP (stdio CLI package)',
    servicePath: 'packages/spine-network',
    serverManifestPath: stdioManifestRel,
    manifestChecksum: sha256(stdioManifestContent),
    exposure: 'public_edge',
    profile: 'runtime',
    publiclyExposed: true,
    runtime: 'npm-stdio-package',
    portability: 'portable',
    transport: 'stdio',
    endpoint: CANONICAL_MCP_ENDPOINT,
    authScheme: 'one-auth-oauth2',
    ratifiedToolCount: 29,
    observation: 'declared_only',
  })

  for (const server of FIRST_PARTY_MCP_SERVERS) {
    const content = buildServerJson(server)
    files.set(server.manifestPath, content)
    serverEntries.push({
      id: server.id,
      registryIdentifier: server.name,
      title: server.title,
      servicePath: server.servicePath,
      serverManifestPath: server.manifestPath,
      manifestChecksum: sha256(content),
      exposure: server.exposure,
      profile: server.profile,
      publiclyExposed: server.publiclyExposed,
      runtime: server.runtime,
      portability: server.portability,
      transport: server.transport,
      endpoint: server.endpoint,
      authScheme: server.authScheme,
      allowedTenants: server.allowedTenants,
      ratifiedToolCount: server.publiclyExposed ? 29 : null,
      observation: 'declared_only',
    })
  }

  const pluginRegistryEntries = []
  for (const plugin of HOST_PLUGINS) {
    const pluginDir = `plugins/${plugin.id}`
    const metadata = {
      hostId: plugin.id,
      hostFamily: plugin.hostFamily,
      serverKey: 'spinenetworkMCP',
      endpoint: CANONICAL_MCP_ENDPOINT,
      authScheme: 'one-auth-oauth2',
      ratifiedToolCount: 29,
      publicToolsChecksum,
      observation: 'declared_only',
      published: false,
      discoveryIsNotEligibility: true,
    }
    const pluginManifest = {
      version: '1.0.0',
      id: plugin.id,
      name: plugin.name,
      displayName: plugin.displayName,
      description: `Governed Spine Network MCP plugin for ${plugin.displayName}.`,
      homepage: 'https://spineworkspace.com',
      repository: CANONICAL_REPO_URL,
      license: 'Apache-2.0',
      transport: plugin.transport,
      installFormat: plugin.installFormat,
      mcpServerKey: 'spinenetworkMCP',
      endpoint: CANONICAL_MCP_ENDPOINT,
      requiredEnv: [
        'SPINEWORKSPACE_MCP_URL',
        'SPINEWORKSPACE_TENANT_ID',
        'SPINEWORKSPACE_ORGANIZATION_ID',
        'SPINEWORKSPACE_CLIENT_ID',
      ],
      optionalEnv: ['SPINEWORKSPACE_ACCOUNT_ID'],
      auth: {
        scheme: 'one-auth-oauth2',
        issuer: CANONICAL_AUTH_ISSUER,
        audience: CANONICAL_AUTH_AUDIENCE,
      },
      metadata,
    }

    const rendered = plugin.renderFiles({ version: '1.0.0', metadata, pluginManifest })
    const renderedChecksums = {}
    for (const [relFile, content] of Object.entries(rendered)) {
      const fullRel = `${pluginDir}/${relFile}`
      files.set(fullRel, content)
      renderedChecksums[relFile] = sha256(content)
    }
    const readmeContent = buildPluginReadme(plugin)
    files.set(`${pluginDir}/README.md`, readmeContent)
    renderedChecksums['README.md'] = sha256(readmeContent)

    pluginRegistryEntries.push({
      id: plugin.id,
      name: plugin.name,
      displayName: plugin.displayName,
      hostFamily: plugin.hostFamily,
      transport: plugin.transport,
      installFormat: plugin.installFormat,
      directory: pluginDir,
      files: Object.keys(renderedChecksums).sort(),
      checksums: renderedChecksums,
      mcpServerKey: 'spinenetworkMCP',
      endpoint: CANONICAL_MCP_ENDPOINT,
      observation: 'declared_only',
      published: false,
    })
  }

  const pluginRegistry = {
    version: 'spine-plugin-registry.v1',
    description:
      'Canonical AI host plugin registry for Spine Workspace. All plugins bind exclusively to spinenetworkMCP (29 ratified public tools) using One Auth OAuth2 and parameterized Rule R27 identifiers. Declared artifacts only; no external marketplace publication is implied.',
    serverKey: 'spinenetworkMCP',
    endpoint: CANONICAL_MCP_ENDPOINT,
    publicToolsContract: 'services/mcp-connector/contracts/public-tools.json',
    publicToolsChecksum,
    ratifiedToolCount: 29,
    marketplaceRepository: 'github:Spineorg/spine-marketplace',
    observation: 'declared_only',
    plugins: pluginRegistryEntries,
  }
  const pluginRegistryRaw = JSON.stringify(pluginRegistry, null, 2) + '\n'
  files.set('plugins/registry.json', pluginRegistryRaw)

  const pluginsReadme = [
    '# Spine Workspace AI Host Plugins',
    '',
    'Canonical, deterministic host plugin bundles generated by `node tools/sync-mcp-ecosystem.mjs`.',
    'Every plugin binds exclusively to the parameterized **`spinenetworkMCP`** public edge (`https://mcp.spineworkspace.com/mcp`, 29 ratified semantic tools, One Auth OAuth2). No plugin embeds credentials or exposes internal MCP control-plane servers.',
    '',
    '| Host | Plugin ID | Format | Transport | Directory |',
    '|---|---|---|---|---|',
    ...pluginRegistryEntries.map(
      entry => `| ${entry.displayName} | \`${entry.id}\` | \`${entry.installFormat}\` | \`${entry.transport}\` | [\`${entry.directory}\`](./${entry.id}) |`,
    ),
    '',
    'Verify zero drift with:',
    '',
    '```bash',
    'node tools/sync-mcp-ecosystem.mjs --check',
    '```',
    '',
  ].join('\n')
  files.set('plugins/README.md', pluginsReadme)

  const mcpRegistry = {
    version: 'spine-mcp-registry.v1',
    description:
      'Canonical Spine Workspace MCP Server Registry uniting all first-party MCP server descriptors, public/internal exposure boundaries, Rule R27/R28 invariants, host plugins, and external capability registry links. Declared configuration only; no live runtime observation is implied.',
    releaseAuthority: 'github:Spineorg/spineworkspace-live-1',
    observation: 'declared_only',
    invariants: {
      publicServerKey: 'spinenetworkMCP',
      publicEndpoint: CANONICAL_MCP_ENDPOINT,
      disallowedPublicEndpoint: DISALLOWED_BARE_GATEWAY,
      ratifiedPublicToolCount: 29,
      publicToolsContract: 'services/mcp-connector/contracts/public-tools.json',
      publicToolsChecksum,
      internalToolsExcludedFromPublicEdge: true,
      discoveryIsNotEligibility: true,
      dynamicTenantBinding: true,
    },
    clientTemplate: {
      spinenetworkMCP: buildRemoteServerEntry(),
    },
    firstPartyServers: serverEntries,
    externalRegistryRefs: {
      globalMcpRegistry: {
        path: 'config/capabilities/mcp-global.json',
        version: globalMcp.version,
        declaredServerCount: globalMcp.servers.length,
      },
      unifiedCapabilityRegistry: {
        path: 'packages/capability/src/unified-mcp-registry.ts',
        profiles: ['dev', 'runtime'],
      },
      agentClientsProjection: {
        path: 'config/capabilities/agent-clients.json',
        profile: 'config/profiles/engineering.json',
        renderer: 'scripts/mcp/render-agent-configs.mjs',
      },
      hostPluginRegistry: {
        path: 'plugins/registry.json',
        checksum: sha256(pluginRegistryRaw),
        pluginCount: pluginRegistryEntries.length,
      },
    },
  }
  files.set('config/mcp/registry.json', JSON.stringify(mcpRegistry, null, 2) + '\n')

  return {
    files,
    summary: {
      firstPartyServers: serverEntries.length,
      generatedServerManifests: FIRST_PARTY_MCP_SERVERS.length,
      hostPlugins: pluginRegistryEntries.length,
      totalGeneratedFiles: files.size,
      ratifiedPublicTools: 29,
    },
  }
}

export function syncMcpEcosystem(rootDir = fileURLToPath(new URL('..', import.meta.url)), options = {}) {
  const root = resolve(rootDir)
  const check = Boolean(options.check)
  const { files, summary } = buildMcpEcosystemFiles(root)
  const drifted = []
  const policyViolations = []

  for (const [relPath, expected] of files.entries()) {
    if (relPath !== 'config/mcp/registry.json' && expected.includes(DISALLOWED_BARE_GATEWAY)) {
      policyViolations.push(`${relPath}: must never reference bare ${DISALLOWED_BARE_GATEWAY}`)
    }
    if (expected.includes('DESCOPE_HOST_KEY') || expected.includes('descope-access-key')) {
      policyViolations.push(`${relPath}: must not reference retired Descope host keys`)
    }
    const absPath = join(root, relPath)
    if (check) {
      if (!existsSync(absPath) || readFileSync(absPath, 'utf8') !== expected) {
        drifted.push(relPath)
      }
    } else {
      mkdirSync(dirname(absPath), { recursive: true })
      writeFileSync(absPath, expected, 'utf8')
    }
  }

  return {
    ok: drifted.length === 0 && policyViolations.length === 0,
    checked: check,
    drifted,
    policyViolations,
    summary,
  }
}

const isEntrypoint = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isEntrypoint) {
  const check = process.argv.includes('--check')
  const result = syncMcpEcosystem(undefined, { check })
  console.log(JSON.stringify(result, null, 2))
  if (!result.ok) {
    process.exitCode = 1
  }
}
