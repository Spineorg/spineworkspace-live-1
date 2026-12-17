/**
 * Developer content — shared between SdkManagerPage and DocumentationPage.
 * Accurate, calm customer-facing material. No internal code names or
 * normalization mechanisms. No claim of live production health.
 */

export type SdkPackage = {
  id: string
  name: string
  version: string
  status: 'published' | 'preview'
  registry: string
  description: string
  category: 'Network' | 'Client' | 'Tooling'
  tools?: number
  snippet?: string
}

export const SDK_PACKAGES: SdkPackage[] = [
  {
    id: 'iw-spine-network',
    name: 'iw-spine-network',
    version: '1.1.0',
    status: 'published',
    registry: 'npm',
    description:
      'Published Platform SDK for Spine Network integration. Exposes 29 public semantic MCP tools through a CLI and gateway interface. Installable from npm.',
    category: 'Network',
    tools: 29,
    snippet: `// MCP host configuration — the CLI starts a stdio MCP server
{
  "mcpServers": {
    "iw-spine-network": {
      "command": "npx",
      "args": [
        "-y",
        "iw-spine-network@1.1.0",
        "--gateway-url",
        "https://gateway.spineworkspace.com",
        "--session",
        "$IW_SESSION"
      ]
    }
  }
}`, 
  },
  {
    id: 'ts-sdk-contract',
    name: '@spineworkspace/platform-sdk',
    version: '0.0.0-contract.3',
    status: 'preview',
    registry: 'npm (not published)',
    description:
      'TypeScript SDK contract preview. Interface definitions and type guards for Platform resources. Not installable from a public registry.',
    category: 'Client',
    snippet: `import type { PlatformResource, TypedRequest } from '@spineworkspace/platform-sdk';

// Contract preview only — not published to npm
function prepareRequest<T extends PlatformResource>(
  req: TypedRequest<T>
): TypedRequest<T> {
  return req;
}`,
  },
  {
    id: 'py-sdk-contract',
    name: 'spineworkspace-platform',
    version: '0.0.0-contract.2',
    status: 'preview',
    registry: 'PyPI (not published)',
    description:
      'Python SDK contract preview. Async client interfaces for Spine Network operations. Not installable from a public index.',
    category: 'Client',
    snippet: `import os
# Preview contract only — not published to PyPI
from spineworkspace_platform import SpineClient

# This interface is a preview and may change
client = SpineClient(
    gateway_url=os.environ["SPINE_GATEWAY_URL"],
    session=os.environ["IW_SESSION"],
)`,
  },
  {
    id: 'cli-tooling',
    name: '@spineworkspace/cli',
    version: '0.0.0-contract.1',
    status: 'preview',
    registry: 'npm (not published)',
    description:
      'CLI contract preview for scaffolding, validation, and local development workflows. Not installable from a public registry.',
    category: 'Tooling',
    snippet: `# Preview contract only — not published
npx @spineworkspace/cli validate --schema registry.json`,
  },
]

export type DocArticle = {
  id: string
  title: string
  category: string
  meta: string
  relatedModules: string[]
  sections: { heading: string; id: string; body: string }[]
}

export const DOC_ARTICLES: DocArticle[] = [
  {
    id: 'quickstart',
    title: 'Quickstart',
    category: 'Getting Started',
    meta: 'Connect, verify, and make your first scoped call',
    relatedModules: ['connectors', 'integrations', 'activation'],
    sections: [
      {
        heading: 'What you need',
        id: 'what-you-need',
        body:
          'A Spine workspace, a supported provider connection, and a valid session token stored in your environment. No local server is required for read-only discovery.',
      },
      {
        heading: 'Create a connection',
        id: 'create-a-connection',
        body:
          'Open the Connector Marketplace, select a provider, and create a connection record. The record starts as discovered, not granted. OAuth custody and scope verification are separate steps.',
      },
      {
        heading: 'Verify activation',
        id: 'verify-activation',
        body:
          'Use the Activation Hub to find the frozen activation plan and open its review. Confirm provider authorization and mapping separately, then inspect execution and independent readback in the receipt.',
      },
      {
        heading: 'Call your first tool',
        id: 'call-your-first-tool',
        body:
          'With a verified connection, start the iw-spine-network CLI as an MCP stdio server. Your AI host can then use initialize, tools/list, and tools/call. Direct Gateway tool requests use /api/v1/spine-network/tools/{name} with an arguments object. The session token is read from the IW_SESSION environment variable.\n\n```bash\nnpx iw-spine-network@1.1.0 \\\n  --gateway-url https://gateway.spineworkspace.com \\\n  --session "$IW_SESSION"\n```',
      },
    ],
  },
  {
    id: 'sdk-overview',
    title: 'Platform SDK',
    category: 'Development',
    meta: 'Install, configure, and call Spine Network from your code',
    relatedModules: ['packages', 'bindings', 'api'],
    sections: [
      {
        heading: 'Published package',
        id: 'published-package',
        body:
          'iw-spine-network@1.1.0 is the current published Spine Network MCP package. It provides a stdio CLI and server helpers for 29 public semantic tools routed through the Spine Gateway.',
      },
      {
        heading: 'Environment-first configuration',
        id: 'environment-first-configuration',
        body:
          'Always read IW_SESSION from the environment. Never embed a token in source code, configuration files, or version control. Set SPINE_GATEWAY_URL to target a specific environment gateway.',
      },
      {
        heading: 'Gateway endpoint',
        id: 'gateway-endpoint',
        body:
          'The public gateway is https://gateway.spineworkspace.com. Individual tools are invoked at /api/v1/spine-network/tools/{name}. Pass the gateway URL and session token as CLI flags or environment variables.',
      },
      {
        heading: 'Contract previews',
        id: 'contract-previews',
        body:
          'TypeScript and Python SDK contract previews are available for review. They are not published to public registries and must not be treated as stable releases. Do not attempt to install them with npm or pip.',
      },
    ],
  },
  {
    id: 'schema-registry',
    title: 'Schema Registry',
    category: 'Development',
    meta: 'Versioned contracts for entities, events, and capabilities',
    relatedModules: ['fabric', 'routes', 'capabilities'],
    sections: [
      {
        heading: 'Purpose',
        id: 'purpose',
        body:
          'The current Schema Registry screen presents sample, versioned JSON Schema definitions for business entities and execution evidence. It is a read-only contract preview, not yet a live source of truth for SDK generation.',
      },
      {
        heading: 'Registration',
        id: 'registration',
        body:
          'Schemas are registered through a governed proposal. Registration does not activate the schema. Activation requires a separate approval and readback cycle.',
      },
      {
        heading: 'Versioning',
        id: 'versioning',
        body:
          'Schemas use semantic versioning. Breaking changes require a new major version and a migration plan. Non-breaking additions are minor version increments.',
      },
      {
        heading: 'Compatibility checks',
        id: 'compatibility-checks',
        body:
          'Compatibility metadata is displayed for review. The current sample service does not enforce compatibility on registration. New schemas still require a governed proposal, backend validation, approval, and readback before activation.',
      },
    ],
  },
  {
    id: 'entity360',
    title: 'Entity360',
    category: 'Data Model',
    meta: 'Canonical entity resolution with provenance and redaction',
    relatedModules: ['fabric', 'memory', 'twin'],
    sections: [
      {
        heading: 'What is Entity360',
        id: 'what-is-entity360',
        body:
          'Entity360 is the canonical representation of a business object in Spine Fabric. It merges declared schema, observed connector data, living knowledge, and governed decisions into a single reconciled view.',
      },
      {
        heading: 'Records and relationships',
        id: 'records-and-relationships',
        body:
          'The current Entity360 screen links business records, decisions, work items, and living knowledge in one navigable view. Sample relationships open the related record without changing its underlying data.',
      },
      {
        heading: 'Evidence scope',
        id: 'evidence-scope',
        body:
          'Every source row names its provider record, observation label, checksum, and access scope. These labels let a reviewer distinguish source evidence from the entity revision and from an independent readback.',
      },
      {
        heading: 'Freshness',
        id: 'freshness',
        body:
          'Every Entity360 record carries a freshness timestamp and source provenance. Stale records are labeled explicitly. The system does not silently return cached data without disclosure.',
      },
    ],
  },
  {
    id: 'spine-network-mcp',
    title: 'Spine Network MCP',
    category: 'Integration',
    meta: 'Model Context Protocol tools for Spine operations',
    relatedModules: ['mcp-marketplace', 'capabilities', 'agentic-tools'],
    sections: [
      {
        heading: 'MCP overview',
        id: 'mcp-overview',
        body:
          'Spine Network exposes 29 public semantic MCP tools through the gateway at https://gateway.spineworkspace.com. These tools let AI hosts and custom clients read context, query business state, prepare governed actions, and inspect execution evidence.',
      },
      {
        heading: 'Public tools',
        id: 'public-tools',
        body:
          'The 29 public tools are: get_my_continuity, get_active_context, get_my_focus, get_context, get_changes, get_related, get_history, get_commitments, get_decisions, get_permitted_memory, get_relevant_knowledge, ask_twin, assign_twin, get_prepared_work, get_available_actions, prepare_action, get_action_plan, approve_action, store_in_spine, get_goals, get_kpis, get_signals, get_work, get_evidence, get_business_context, get_context_continuity, get_entity_detail, get_change_impact, get_impact_summary. Each tool has a JSON Schema input contract published in the tool registry.',
      },
      {
        heading: 'Host configuration',
        id: 'host-configuration',
        body:
          'Each supported AI host has a documented configuration path. Hosts must declare the MCP server URL, authentication method, and effective scope. Scope is verified independently at runtime.',
      },
      {
        heading: 'Governed acts',
        id: 'governed-acts',
        body:
          'Tools that modify state — such as prepare_action, approve_action, and store_in_spine — create governed proposals. The tool returns a reference. Approval and execution are separate from the initial tool call and require human review.',
      },
    ],
  },
  {
    id: 'approvals-readback',
    title: 'Approvals and Readback',
    category: 'Governance',
    meta: 'Human approval over immutable execution plans',
    relatedModules: ['approvals', 'executions', 'audit'],
    sections: [
      {
        heading: 'Frozen plans',
        id: 'frozen-plans',
        body:
          'A proposal creates an immutable plan with a unique planHash. The planHash binds the approval to an exact set of operations. Any modification creates a new planHash.',
      },
      {
        heading: 'Approval workflow',
        id: 'approval-workflow',
        body:
          'Approvers review the plan, required scope, and risk classification. Approval is recorded with a reason and timestamp. Rejection is also recorded and requires a reason.',
      },
      {
        heading: 'Execution and readback',
        id: 'execution-and-readback',
        body:
          'After approval, the plan is dispatched for execution. Execution produces a receipt. Independent readback verifies the receipt against the actual system state. Only matched readback marks the execution as reconciled.',
      },
      {
        heading: 'Audit trail',
        id: 'audit-trail',
        body:
          'Every proposal, approval, execution, and readback is recorded in Fortress Audit. The trail includes actor identity, scope, correlation IDs, and version evidence.',
      },
    ],
  },
  {
    id: 'sandbox-production',
    title: 'Sandbox and Production',
    category: 'Operations',
    meta: 'Environment boundaries, promotion, and isolation',
    relatedModules: ['deployment', 'configuration', 'organization'],
    sections: [
      {
        heading: 'Environment separation',
        id: 'environment-separation',
        body:
          'Sandbox, Staging, and Production are isolated workspaces. Data does not flow automatically between them. Promotion requires a governed proposal with a frozen plan and verified readback.',
      },
      {
        heading: 'Configuration drift',
        id: 'configuration-drift',
        body:
          'The Configuration Manager compares declared configuration against observed state. Drift is reported explicitly. Drifted keys must be reviewed before promotion.',
      },
      {
        heading: 'Promotion process',
        id: 'promotion-process',
        body:
          'Promotion from Staging to Production requires approval from the configured approver set. The plan is frozen, executed, and verified with independent readback before the change is considered complete.',
      },
      {
        heading: 'Rollback',
        id: 'rollback',
        body:
          'Rollback is a governed act. It requires a new proposal, approval, and execution. The system does not assume automatic rollback is safe. Each rollback is verified with readback.',
      },
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    category: 'Support',
    meta: 'Common issues and how to resolve them',
    relatedModules: ['observability', 'settings', 'api'],
    sections: [
      {
        heading: 'Connection not authorized',
        id: 'connection-not-authorized',
        body:
          'A connection record can exist without a current OAuth grant. Check the binding in Integration Manager and the plan in Activation Hub. Verify missing scopes with the provider or consenting host.',
      },
      {
        heading: 'Stale context',
        id: 'stale-context',
        body:
          'Context bundles carry freshness timestamps. If freshness exceeds the declared SLA, the bundle is marked stale. Trigger a knowledge refresh or check the pipeline status for blocked ingestion.',
      },
      {
        heading: 'Approval not appearing',
        id: 'approval-not-appearing',
        body:
          'Proposals are scoped to the workspace and environment where they were created. Ensure you are viewing the correct scope. Pending proposals also require the correct role to appear in the approval queue.',
      },
      {
        heading: 'MCP tool returns permission denied',
        id: 'mcp-tool-returns-permission-denied',
        body:
          'MCP tools enforce deny-wins access. Check the effective scope at Platform, Tenant, Workspace, and User levels. A single Deny at any level blocks the operation.',
      },
      {
        heading: 'CLI call fails',
        id: 'cli-call-fails',
        body:
          'Verify that IW_SESSION is exported in your environment and that the gateway URL is correct. Check the tool name against the published registry. Review the CLI output for the exact error returned by the gateway.',
      },
    ],
  },
]
